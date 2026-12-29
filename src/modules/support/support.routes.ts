import { Router } from 'express';
import { Prisma, Role, TicketStatus } from '@prisma/client';
import { z } from 'zod';
import { prisma } from '../../config/database';
import { authenticate, authorize } from '../../middlewares/auth.middleware';
import { validate } from '../../middlewares/validate.middleware';
import { ticketNumber } from '../../lib/codes';
import { param, q } from '../../lib/http';
import { notify, notifyAdmins } from '../../lib/notify';
import { EVENTS, emitTo, rooms } from '../../realtime/io';
import { ApiError } from '../../utils/ApiError';
import { asyncHandler } from '../../utils/asyncHandler';
import { created, ok } from '../../utils/response';

const router = Router();
router.use(authenticate);

const listInclude = { user: { select: { name: true, email: true, role: true } }, assignee: { select: { name: true } }, _count: { select: { messages: true } } } satisfies Prisma.SupportTicketInclude;

router.post('/', validate(z.object({
  subject: z.string().min(5).max(200),
  message: z.string().min(5).max(5000),
  orderId: z.string().uuid().optional(),
  priority: z.enum(['LOW', 'MEDIUM', 'HIGH', 'URGENT']).default('MEDIUM'),
})), asyncHandler(async (req, res) => {
  const ticket = await prisma.supportTicket.create({
    data: {
      ticketNumber: ticketNumber(), userId: req.user!.id, subject: req.body.subject, orderId: req.body.orderId, priority: req.body.priority,
      messages: { create: { senderId: req.user!.id, body: req.body.message } },
    },
    include: listInclude,
  });
  await notifyAdmins('SUPPORT', `New ticket · ${req.body.priority.toLowerCase()} priority`, `${ticket.ticketNumber}: ${ticket.subject}`, { ticketId: ticket.id });
  created(res, ticket, `Ticket ${ticket.ticketNumber} created`);
}));

router.get('/mine', asyncHandler(async (req, res) =>
  ok(res, await prisma.supportTicket.findMany({ where: { userId: req.user!.id }, orderBy: { updatedAt: 'desc' }, include: listInclude }))));

router.get('/', authorize(Role.SUPER_ADMIN), asyncHandler(async (req, res) => {
  const status = q(req, 'status') as TicketStatus | undefined;
  ok(res, await prisma.supportTicket.findMany({ where: status ? { status } : {}, orderBy: [{ status: 'asc' }, { updatedAt: 'desc' }], take: 200, include: listInclude }));
}));

const loadTicket = async (id: string, user: { id: string; role: Role }) => {
  const ticket = await prisma.supportTicket.findUnique({
    where: { id },
    include: { ...listInclude, messages: { orderBy: { createdAt: 'asc' }, include: { sender: { select: { name: true, role: true } } } } },
  });
  if (!ticket || (user.role !== 'SUPER_ADMIN' && ticket.userId !== user.id)) throw ApiError.notFound('Ticket not found');
  return ticket;
};

router.get('/:id', asyncHandler(async (req, res) => ok(res, await loadTicket(param(req, 'id'), req.user!))));

router.post('/:id/messages', validate(z.object({ body: z.string().min(1).max(5000) })), asyncHandler(async (req, res) => {
  const ticket = await loadTicket(param(req, 'id'), req.user!);
  if (ticket.status === 'CLOSED') throw ApiError.badRequest('Ticket is closed');
  const isStaff = req.user!.role === 'SUPER_ADMIN';
  const message = await prisma.$transaction(async (tx) => {
    const m = await tx.supportMessage.create({ data: { ticketId: ticket.id, senderId: req.user!.id, body: req.body.body }, include: { sender: { select: { id: true, name: true, role: true } } } });
    await tx.supportTicket.update({
      where: { id: ticket.id },
      data: { status: isStaff && ticket.status === 'OPEN' ? 'IN_PROGRESS' : ticket.status, ...(isStaff && !ticket.assigneeId && { assigneeId: req.user!.id }) },
    });
    if (isStaff) await notify(ticket.userId, 'SUPPORT', 'Support replied', `${ticket.ticketNumber}: ${ticket.subject}`, { ticketId: ticket.id }, tx);
    else if (ticket.assigneeId) await notify(ticket.assigneeId, 'SUPPORT', 'Customer replied', `${ticket.ticketNumber}: ${ticket.subject}`, { ticketId: ticket.id }, tx);
    return m;
  });
  if (!isStaff && !ticket.assigneeId) await notifyAdmins('SUPPORT', 'Customer replied', `${ticket.ticketNumber}: ${ticket.subject}`, { ticketId: ticket.id });
  // live update for anyone viewing the ticket (the customer and the support team)
  emitTo([rooms.user(ticket.userId), rooms.admins], EVENTS.supportMessage, { ticketId: ticket.id, message });
  ok(res, await loadTicket(ticket.id, req.user!), 'Message sent');
}));

router.patch('/:id', authorize(Role.SUPER_ADMIN), validate(z.object({
  status: z.enum(['OPEN', 'IN_PROGRESS', 'RESOLVED', 'CLOSED']).optional(),
  priority: z.enum(['LOW', 'MEDIUM', 'HIGH', 'URGENT']).optional(),
})), asyncHandler(async (req, res) => {
  const ticket = await prisma.supportTicket.update({ where: { id: param(req, 'id') }, data: { ...req.body, assigneeId: req.user!.id } });
  if (req.body.status) await notify(ticket.userId, 'SUPPORT', `Ticket ${req.body.status.toLowerCase().replace('_', ' ')}`, `${ticket.ticketNumber}: ${ticket.subject}`, { ticketId: ticket.id });
  ok(res, await loadTicket(ticket.id, req.user!), 'Ticket updated');
}));

export default router;
