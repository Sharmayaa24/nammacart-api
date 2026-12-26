import { Router } from 'express';
import { DeliveryStatus, Prisma, Role } from '@prisma/client';
import { z } from 'zod';
import { prisma } from '../../config/database';
import { authenticate, authorize } from '../../middlewares/auth.middleware';
import { validate } from '../../middlewares/validate.middleware';
import { param, q } from '../../lib/http';
import { ApiError } from '../../utils/ApiError';
import { asyncHandler } from '../../utils/asyncHandler';
import { getPagination, paged } from '../../utils/pagination';
import { ok } from '../../utils/response';

const router = Router();
router.use(authenticate, authorize(Role.SELLER, Role.SUPER_ADMIN));

router.get('/', asyncHandler(async (req, res) => {
  const { page, limit, skip } = getPagination(req);
  const status = q(req, 'status') as DeliveryStatus | undefined;
  const where: Prisma.DeliveryWhereInput = {
    ...(status && { status }),
    ...(q(req, 'late') === 'true' && { deliveredAt: null, promisedBy: { lt: new Date() }, order: { status: { notIn: ['CANCELLED', 'DELIVERED'] } } }),
    ...(req.user!.role === 'SELLER' && { order: { shop: { ownerId: req.user!.id } } }),
  };
  const [items, total] = await Promise.all([
    prisma.delivery.findMany({
      where, skip, take: limit, orderBy: { promisedBy: 'asc' },
      include: { order: { select: { id: true, orderNumber: true, status: true, shippingAddress: true, shop: { select: { name: true } }, buyer: { select: { name: true, phone: true } } } } },
    }),
    prisma.delivery.count({ where }),
  ]);
  ok(res, paged(items, total, page, limit));
}));

router.patch('/:id', validate(z.object({ partner: z.string().max(60).optional(), trackingNumber: z.string().max(80).optional() })),
  asyncHandler(async (req, res) => {
    const delivery = await prisma.delivery.findUnique({ where: { id: param(req, 'id') }, include: { order: { include: { shop: true } } } });
    if (!delivery || (req.user!.role === 'SELLER' && delivery.order.shop.ownerId !== req.user!.id)) throw ApiError.notFound('Delivery not found');
    ok(res, await prisma.delivery.update({ where: { id: delivery.id }, data: req.body }), 'Delivery updated');
  }));

export default router;
