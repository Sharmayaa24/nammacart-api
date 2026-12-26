import { Router } from 'express';
import { Prisma, Role } from '@prisma/client';
import { z } from 'zod';
import { prisma } from '../../config/database';
import { authenticate, authorize } from '../../middlewares/auth.middleware';
import { validate } from '../../middlewares/validate.middleware';
import { param } from '../../lib/http';
import { notify } from '../../lib/notify';
import { getSellerShop } from '../../lib/shopAccess';
import { ApiError } from '../../utils/ApiError';
import { asyncHandler } from '../../utils/asyncHandler';
import { created, ok } from '../../utils/response';

const router = Router();
const CYCLE_MONTHS = { MONTHLY: 1, QUARTERLY: 3, YEARLY: 12 } as const;

const planSchema = z.object({
  name: z.string().min(2).max(80),
  description: z.string().max(500).optional(),
  price: z.coerce.number().min(0),
  billingCycle: z.enum(['MONTHLY', 'QUARTERLY', 'YEARLY']),
  shopType: z.enum(['RETAIL', 'WHOLESALE', 'CUSTOM']).default('WHOLESALE'),
  maxProducts: z.coerce.number().int().positive().optional().nullable(),
  features: z.record(z.string(), z.unknown()).optional(),
  isActive: z.boolean().default(true),
});

// Public plan list
router.get('/plans', asyncHandler(async (_req, res) =>
  ok(res, await prisma.subscriptionPlan.findMany({ where: { isActive: true }, orderBy: { price: 'asc' } }))));

// Admin
router.get('/plans/all', authenticate, authorize(Role.SUPER_ADMIN), asyncHandler(async (_req, res) =>
  ok(res, await prisma.subscriptionPlan.findMany({ orderBy: { price: 'asc' }, include: { _count: { select: { subscriptions: { where: { status: 'ACTIVE' } } } } } }))));
router.post('/plans', authenticate, authorize(Role.SUPER_ADMIN), validate(planSchema), asyncHandler(async (req, res) =>
  created(res, await prisma.subscriptionPlan.create({ data: req.body as Prisma.SubscriptionPlanCreateInput }), 'Plan created')));
router.patch('/plans/:id', authenticate, authorize(Role.SUPER_ADMIN), validate(planSchema), asyncHandler(async (req, res) =>
  ok(res, await prisma.subscriptionPlan.update({ where: { id: param(req, 'id') }, data: req.body as Prisma.SubscriptionPlanUpdateInput }), 'Plan updated')));
router.get('/', authenticate, authorize(Role.SUPER_ADMIN), asyncHandler(async (_req, res) =>
  ok(res, await prisma.shopSubscription.findMany({ orderBy: { createdAt: 'desc' }, take: 200, include: { plan: true, shop: { select: { name: true, type: true } } } }))));

// Seller (wholesale dealers / shops only)
router.get('/mine', authenticate, authorize(Role.SELLER), asyncHandler(async (req, res) => {
  const shop = await getSellerShop(req.user!.id);
  ok(res, await prisma.shopSubscription.findMany({ where: { shopId: shop.id }, orderBy: { createdAt: 'desc' }, include: { plan: true } }));
}));

/** Subscribe — MOCK payment: activates immediately. Wire to the payment gateway later. */
router.post('/subscribe', authenticate, authorize(Role.SELLER), validate(z.object({ planId: z.string().uuid() })), asyncHandler(async (req, res) => {
  const shop = await getSellerShop(req.user!.id);
  if (shop.status !== 'APPROVED') throw ApiError.badRequest('Your shop must be approved first');
  const plan = await prisma.subscriptionPlan.findFirst({ where: { id: req.body.planId, isActive: true } });
  if (!plan) throw ApiError.notFound('Plan not found');
  const now = new Date();
  const endsAt = new Date(now);
  endsAt.setMonth(endsAt.getMonth() + CYCLE_MONTHS[plan.billingCycle]);
  const sub = await prisma.$transaction(async (tx) => {
    await tx.shopSubscription.updateMany({ where: { shopId: shop.id, status: 'ACTIVE' }, data: { status: 'CANCELLED', autoRenew: false } });
    return tx.shopSubscription.create({ data: { shopId: shop.id, planId: plan.id, status: 'ACTIVE', startsAt: now, endsAt }, include: { plan: true } });
  });
  await notify(req.user!.id, 'SHOP', 'Subscription active', `${plan.name} is active until ${endsAt.toDateString()}`);
  created(res, sub, `Subscribed to ${plan.name}`);
}));

router.post('/:id/cancel', authenticate, authorize(Role.SELLER), asyncHandler(async (req, res) => {
  const shop = await getSellerShop(req.user!.id);
  const sub = await prisma.shopSubscription.findFirst({ where: { id: param(req, 'id'), shopId: shop.id } });
  if (!sub) throw ApiError.notFound('Subscription not found');
  ok(res, await prisma.shopSubscription.update({ where: { id: sub.id }, data: { autoRenew: false, status: 'CANCELLED' } }), 'Subscription cancelled');
}));

export default router;
