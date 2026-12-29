import { Router } from 'express';
import { pushRefresh } from '../../lib/notify';
import { Role } from '@prisma/client';
import { z } from 'zod';
import { prisma } from '../../config/database';
import { authenticate, authorize } from '../../middlewares/auth.middleware';
import { validate } from '../../middlewares/validate.middleware';
import { param } from '../../lib/http';
import { asyncHandler } from '../../utils/asyncHandler';
import { ok } from '../../utils/response';

const router = Router();
router.use(authenticate);

router.get('/mine', asyncHandler(async (req, res) => {
  const [items, unread] = await Promise.all([
    prisma.notification.findMany({ where: { userId: req.user!.id }, orderBy: { createdAt: 'desc' }, take: 50 }),
    prisma.notification.count({ where: { userId: req.user!.id, readAt: null } }),
  ]);
  ok(res, { items, unread });
}));

router.patch('/read-all', asyncHandler(async (req, res) => {
  await prisma.notification.updateMany({ where: { userId: req.user!.id, readAt: null }, data: { readAt: new Date() } });
  ok(res, null, 'All marked as read');
}));

router.patch('/:id/read', asyncHandler(async (req, res) => {
  await prisma.notification.updateMany({ where: { id: param(req, 'id'), userId: req.user!.id }, data: { readAt: new Date() } });
  ok(res, null);
}));

// Admin broadcast to a role (or everyone)
router.post('/broadcast', authorize(Role.SUPER_ADMIN), validate(z.object({
  title: z.string().min(3).max(200),
  body: z.string().min(3).max(1000),
  role: z.enum(['SELLER', 'BUYER', 'ALL']).default('ALL'),
})), asyncHandler(async (req, res) => {
  const users = await prisma.user.findMany({ where: { status: 'ACTIVE', ...(req.body.role !== 'ALL' && { role: req.body.role }) }, select: { id: true } });
  // Batched insert — for very large audiences, move to a background job
  const result = await prisma.notification.createMany({ data: users.map((u) => ({ userId: u.id, type: 'SYSTEM', title: req.body.title, body: req.body.body })) });
  pushRefresh(req.body.role === 'ALL' ? undefined : (req.body.role as Role), { title: req.body.title, body: req.body.body });
  ok(res, { sent: result.count }, `Sent to ${result.count} users`);
}));

export default router;
