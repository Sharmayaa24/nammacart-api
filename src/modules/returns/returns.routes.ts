import { Router } from 'express';
import { Prisma, ReturnStatus, Role } from '@prisma/client';
import { z } from 'zod';
import { prisma } from '../../config/database';
import { BUSINESS } from '../../constants/business';
import { authenticate, authorize } from '../../middlewares/auth.middleware';
import { validate } from '../../middlewares/validate.middleware';
import { param, q } from '../../lib/http';
import { notify } from '../../lib/notify';
import { ApiError } from '../../utils/ApiError';
import { asyncHandler } from '../../utils/asyncHandler';
import { getPagination, paged } from '../../utils/pagination';
import { created, ok } from '../../utils/response';

const router = Router();
router.use(authenticate);

const include = {
  orderItem: { include: { order: { select: { id: true, orderNumber: true, shopId: true, shop: { select: { name: true } } } } } },
  user: { select: { name: true, email: true } },
} satisfies Prisma.ReturnRequestInclude;

// Buyer: request refund / replacement / late-delivery compensation
router.post('/', authorize(Role.BUYER),
  validate(z.object({
    orderItemId: z.string().uuid(),
    type: z.enum(['REFUND', 'REPLACEMENT', 'LATE_DELIVERY_COMPENSATION']),
    reason: z.string().min(5).max(1000),
    images: z.array(z.string().url()).max(5).default([]),
  })),
  asyncHandler(async (req, res) => {
    const item = await prisma.orderItem.findFirst({
      where: { id: req.body.orderItemId, order: { buyerId: req.user!.id } },
      include: { order: { include: { shop: true } }, returnRequests: true },
    });
    if (!item) throw ApiError.notFound('Order item not found');
    const { order } = item;
    if (order.status !== 'DELIVERED') throw ApiError.badRequest('Returns can be requested after delivery');
    if (item.returnRequests.some((r) => r.status !== 'REJECTED')) throw ApiError.conflict('A request already exists for this item');
    const days = (Date.now() - (order.deliveredAt?.getTime() ?? 0)) / 86_400_000;
    if (days > BUSINESS.RETURN_WINDOW_DAYS) throw ApiError.badRequest(`Return window of ${BUSINESS.RETURN_WINDOW_DAYS} days has passed`);
    if (req.body.type === 'LATE_DELIVERY_COMPENSATION') {
      const late = order.expectedDeliveryAt && order.deliveredAt && order.deliveredAt > order.expectedDeliveryAt;
      if (!late) throw ApiError.badRequest('This order was delivered on time');
    }
    const request = await prisma.returnRequest.create({ data: { ...req.body, userId: req.user!.id }, include });
    await notify(order.shop.ownerId, 'RETURN', 'New return request', `${req.body.type.replaceAll('_', ' ')} for ${order.orderNumber}`, { returnId: request.id });
    created(res, request, 'Request submitted');
  }));

router.get('/mine', authorize(Role.BUYER), asyncHandler(async (req, res) =>
  ok(res, await prisma.returnRequest.findMany({ where: { userId: req.user!.id }, orderBy: { createdAt: 'desc' }, include }))));

// Seller / admin
router.get('/', authorize(Role.SELLER, Role.SUPER_ADMIN), asyncHandler(async (req, res) => {
  const { page, limit, skip } = getPagination(req);
  const status = q(req, 'status') as ReturnStatus | undefined;
  const where: Prisma.ReturnRequestWhereInput = {
    ...(status && { status }),
    ...(req.user!.role === 'SELLER' && { orderItem: { order: { shop: { ownerId: req.user!.id } } } }),
  };
  const [items, total] = await Promise.all([
    prisma.returnRequest.findMany({ where, skip, take: limit, orderBy: { createdAt: 'desc' }, include }),
    prisma.returnRequest.count({ where }),
  ]);
  ok(res, paged(items, total, page, limit));
}));

router.patch('/:id', authorize(Role.SELLER, Role.SUPER_ADMIN),
  validate(z.object({ status: z.enum(['APPROVED', 'REJECTED', 'COMPLETED']), refundAmount: z.number().min(0).optional() })),
  asyncHandler(async (req, res) => {
    const r = await prisma.returnRequest.findUnique({ where: { id: param(req, 'id') }, include: { orderItem: { include: { order: { include: { shop: true } } } } } });
    if (!r || (req.user!.role === 'SELLER' && r.orderItem.order.shop.ownerId !== req.user!.id)) throw ApiError.notFound('Request not found');
    const refundAmount = req.body.refundAmount ?? (r.type === 'REFUND' ? Number(r.orderItem.lineTotal) : undefined);
    const updated = await prisma.$transaction(async (tx) => {
      const u = await tx.returnRequest.update({
        where: { id: r.id },
        data: { status: req.body.status, refundAmount, ...(req.body.status !== 'APPROVED' && { resolvedAt: new Date() }) },
        include,
      });
      if (req.body.status === 'COMPLETED' && r.type === 'REFUND' && refundAmount) {
        const order = r.orderItem.order;
        const fullyRefunded = refundAmount >= Number(order.total);
        await tx.order.update({ where: { id: order.id }, data: { paymentStatus: fullyRefunded ? 'REFUNDED' : 'PARTIALLY_REFUNDED', ...(fullyRefunded && { status: 'RETURNED' }) } });
      }
      await notify(r.userId, 'RETURN', `Return ${req.body.status.toLowerCase()}`, `${r.type.replaceAll('_', ' ')} for ${r.orderItem.productName}`, { returnId: r.id }, tx);
      return u;
    });
    ok(res, updated, 'Request updated');
  }));

export default router;
