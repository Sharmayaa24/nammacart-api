import { Router } from 'express';
import { PaymentStatus, Prisma, Role } from '@prisma/client';
import { z } from 'zod';
import { prisma } from '../../config/database';
import { authenticate, authorize } from '../../middlewares/auth.middleware';
import { validate } from '../../middlewares/validate.middleware';
import { param, q } from '../../lib/http';
import { notify } from '../../lib/notify';
import { getSellerShop } from '../../lib/shopAccess';
import { ApiError } from '../../utils/ApiError';
import { asyncHandler } from '../../utils/asyncHandler';
import { getPagination, paged } from '../../utils/pagination';
import { ok } from '../../utils/response';

const router = Router();
const METHODS = ['COD', 'UPI', 'CARD', 'NET_BANKING', 'WALLET'] as const;

/**
 * Pay for a prepaid order.
 * MOCK GATEWAY: marks the payment successful. Replace with Razorpay / Cashfree:
 * create a gateway order here, verify the signature in a webhook, then run the same updates.
 */
router.post('/orders/:orderId/pay', authenticate, authorize(Role.BUYER),
  validate(z.object({ simulate: z.enum(['success', 'failure']).default('success') })),
  asyncHandler(async (req, res) => {
    const order = await prisma.order.findFirst({ where: { id: param(req, 'orderId'), buyerId: req.user!.id }, include: { shop: true } });
    if (!order) throw ApiError.notFound('Order not found');
    if (order.paymentMethod === 'COD') throw ApiError.badRequest('Cash on delivery orders are paid at the door');
    if (order.paymentStatus === 'SUCCESS') throw ApiError.badRequest('Order is already paid');
    if (order.status === 'CANCELLED') throw ApiError.badRequest('Order is cancelled');

    const success = req.body.simulate === 'success';
    const providerRef = `mock_${Date.now().toString(36)}`;
    const result = await prisma.$transaction(async (tx) => {
      await tx.payment.updateMany({
        where: { orderId: order.id, status: { in: ['PENDING', 'FAILED'] } },
        data: { status: success ? 'SUCCESS' : 'FAILED', providerRef, paidAt: success ? new Date() : null },
      });
      const updated = await tx.order.update({
        where: { id: order.id },
        data: { paymentStatus: success ? 'SUCCESS' : 'FAILED', ...(success && order.status === 'PENDING' && { status: 'CONFIRMED' }) },
      });
      if (success) {
        await notify(order.shop.ownerId, 'ORDER', 'Payment received', `${order.orderNumber} is paid — ₹${order.total}`, { orderId: order.id }, tx);
        await notify(order.buyerId, 'PAYMENT', 'Payment successful', `₹${order.total} paid for ${order.orderNumber}`, { orderId: order.id }, tx);
      }
      return updated;
    });
    if (!success) {
      await notify(order.buyerId, 'PAYMENT', 'Payment failed', `Payment for ${order.orderNumber} did not go through. You can retry from the order page.`, { orderId: order.id });
      throw ApiError.badRequest('Payment failed — please try again');
    }
    ok(res, result, 'Payment successful');
  }));

// Seller: customise the payment process for their shop
router.get('/methods', authenticate, authorize(Role.SELLER), asyncHandler(async (req, res) => {
  const shop = await getSellerShop(req.user!.id, q(req, 'shopId'));
  const existing = await prisma.shopPaymentMethod.findMany({ where: { shopId: shop.id } });
  ok(res, METHODS.map((m) => {
    const e = existing.find((x) => x.method === m);
    return { method: m, isEnabled: e?.isEnabled ?? false, extraFee: Number(e?.extraFee ?? 0), config: e?.config ?? null };
  }));
}));

router.put('/methods', authenticate, authorize(Role.SELLER),
  validate(z.object({
    shopId: z.string().uuid().optional(),
    methods: z.array(z.object({ method: z.enum(METHODS), isEnabled: z.boolean(), extraFee: z.number().min(0).default(0), config: z.record(z.string(), z.unknown()).optional() })),
  })),
  asyncHandler(async (req, res) => {
    const shop = await getSellerShop(req.user!.id, req.body.shopId);
    const methods = req.body.methods as { method: (typeof METHODS)[number]; isEnabled: boolean; extraFee: number; config?: Record<string, unknown> }[];
    if (!methods.some((m) => m.isEnabled)) throw ApiError.badRequest('Enable at least one payment method');
    await prisma.$transaction(methods.map((m) => prisma.shopPaymentMethod.upsert({
      where: { shopId_method: { shopId: shop.id, method: m.method } },
      update: { isEnabled: m.isEnabled, extraFee: m.extraFee, config: m.config as Prisma.InputJsonValue | undefined },
      create: { shopId: shop.id, method: m.method, isEnabled: m.isEnabled, extraFee: m.extraFee, config: m.config as Prisma.InputJsonValue | undefined },
    })));
    ok(res, null, 'Payment methods saved');
  }));

// Seller / admin: payment ledger
router.get('/', authenticate, authorize(Role.SELLER, Role.SUPER_ADMIN), asyncHandler(async (req, res) => {
  const { page, limit, skip } = getPagination(req);
  const status = q(req, 'status') as PaymentStatus | undefined;
  const where: Prisma.PaymentWhereInput = {
    ...(status && { status }),
    ...(req.user!.role === 'SELLER' && { order: { shop: { ownerId: req.user!.id } } }),
  };
  const [items, total, sums] = await Promise.all([
    prisma.payment.findMany({ where, skip, take: limit, orderBy: { createdAt: 'desc' }, include: { order: { select: { orderNumber: true, shop: { select: { name: true } }, buyer: { select: { name: true } } } } } }),
    prisma.payment.count({ where }),
    prisma.payment.groupBy({ by: ['status'], where: req.user!.role === 'SELLER' ? { order: { shop: { ownerId: req.user!.id } } } : {}, _sum: { amount: true } }),
  ]);
  ok(res, { ...paged(items, total, page, limit), totals: Object.fromEntries(sums.map((s) => [s.status, Number(s._sum.amount ?? 0)])) });
}));

export default router;
