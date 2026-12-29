import { Router } from 'express';
import { OrderStatus, Prisma, Role } from '@prisma/client';
import { z } from 'zod';
import { prisma } from '../../config/database';
import { authenticate, authorize } from '../../middlewares/auth.middleware';
import { validate } from '../../middlewares/validate.middleware';
import { param, q } from '../../lib/http';
import { ApiError } from '../../utils/ApiError';
import { asyncHandler } from '../../utils/asyncHandler';
import { getPagination, paged } from '../../utils/pagination';
import { created, ok } from '../../utils/response';
import * as svc from './orders.service';

const router = Router();
router.use(authenticate);

const METHODS = ['COD', 'UPI', 'CARD', 'NET_BANKING', 'WALLET'] as const;
const STATUSES = ['PENDING', 'CONFIRMED', 'PACKED', 'SHIPPED', 'OUT_FOR_DELIVERY', 'DELIVERED', 'CANCELLED', 'RETURNED'] as const;

// ── Buyer ─────────────────────────────────────
router.post('/preview', authorize(Role.BUYER),
  validate(z.object({ promoCode: z.string().optional(), redeemPoints: z.number().int().min(0).optional() })),
  asyncHandler(async (req, res) => {
    const p = await svc.previewCheckout(req.user!.id, req.body.promoCode, req.body.redeemPoints);
    ok(res, {
      ...p,
      promo: p.promo ? { code: p.promo.code, description: p.promo.description } : null,
      orders: p.orders.map(({ items, ...o }) => ({ ...o, itemCount: items.reduce((s, i) => s + i.quantity, 0) })),
    });
  }));

router.post('/checkout', authorize(Role.BUYER),
  validate(z.object({
    addressId: z.string().uuid(),
    paymentMethod: z.enum(METHODS),
    paymentMethodsByShop: z.record(z.string(), z.enum(METHODS)).optional(),
    promoCode: z.string().optional(),
    redeemPoints: z.number().int().min(0).optional(),
    notes: z.string().max(500).optional(),
  })),
  asyncHandler(async (req, res) => created(res, await svc.checkout(req.user!.id, req.body), 'Order placed')));

router.get('/mine', authorize(Role.BUYER), asyncHandler(async (req, res) => {
  const { page, limit, skip } = getPagination(req);
  const where: Prisma.OrderWhereInput = { buyerId: req.user!.id };
  const [items, total] = await Promise.all([
    prisma.order.findMany({ where, skip, take: limit, orderBy: { createdAt: 'desc' }, include: svc.orderInclude }),
    prisma.order.count({ where }),
  ]);
  ok(res, paged(items, total, page, limit));
}));

router.post('/:id/cancel', authorize(Role.BUYER, Role.SELLER, Role.SUPER_ADMIN),
  validate(z.object({ reason: z.string().max(300).optional() })),
  asyncHandler(async (req, res) =>
    ok(res, await svc.cancelOrder(param(req, 'id'), { id: req.user!.id, role: req.user!.role }, req.body.reason), 'Order cancelled')));

// ── Seller ────────────────────────────────────
router.get('/shop', authorize(Role.SELLER), asyncHandler(async (req, res) => {
  const { page, limit, skip } = getPagination(req);
  const status = q(req, 'status') as OrderStatus | undefined;
  const where: Prisma.OrderWhereInput = { shop: { ownerId: req.user!.id }, ...(status && { status }) };
  const [items, total] = await Promise.all([
    prisma.order.findMany({ where, skip, take: limit, orderBy: { createdAt: 'desc' }, include: svc.orderInclude }),
    prisma.order.count({ where }),
  ]);
  ok(res, paged(items, total, page, limit));
}));

router.patch('/:id/status', authorize(Role.SELLER, Role.SUPER_ADMIN),
  validate(z.object({ status: z.enum(STATUSES), partner: z.string().optional(), trackingNumber: z.string().optional() })),
  asyncHandler(async (req, res) => {
    const by = { id: req.user!.id, role: req.user!.role as 'SELLER' | 'SUPER_ADMIN' };
    ok(res, await svc.updateStatus(param(req, 'id'), req.body.status, by, req.body), 'Order updated');
  }));

// ── Admin ─────────────────────────────────────
router.get('/', authorize(Role.SUPER_ADMIN), asyncHandler(async (req, res) => {
  const { page, limit, skip } = getPagination(req);
  const status = q(req, 'status') as OrderStatus | undefined;
  const search = q(req, 'q');
  const where: Prisma.OrderWhereInput = {
    ...(status && { status }),
    ...(search && { OR: [{ orderNumber: { contains: search, mode: 'insensitive' } }, { buyer: { email: { contains: search, mode: 'insensitive' } } }] }),
  };
  const [items, total] = await Promise.all([
    prisma.order.findMany({ where, skip, take: limit, orderBy: { createdAt: 'desc' }, include: svc.orderInclude }),
    prisma.order.count({ where }),
  ]);
  ok(res, paged(items, total, page, limit));
}));

// ── Any participant: order detail ─────────────
router.get('/:id', asyncHandler(async (req, res) => {
  const order = await prisma.order.findUnique({
    where: { id: param(req, 'id') },
    include: { ...svc.orderInclude, items: { include: { returnRequests: true, variant: { select: { productId: true, product: { select: { slug: true, images: { take: 1, select: { url: true } } } } } } } } },
  });
  const u = req.user!;
  if (!order) throw ApiError.notFound('Order not found');
  const shop = await prisma.shop.findUnique({ where: { id: order.shopId }, select: { ownerId: true } });
  const allowed = u.role === 'SUPER_ADMIN' || order.buyerId === u.id || shop?.ownerId === u.id;
  if (!allowed) throw ApiError.notFound('Order not found');
  ok(res, order);
}));

export default router;
