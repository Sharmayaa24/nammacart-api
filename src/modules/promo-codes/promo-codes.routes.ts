import { Router } from 'express';
import { Prisma, Role } from '@prisma/client';
import { z } from 'zod';
import { prisma } from '../../config/database';
import { authenticate, authorize } from '../../middlewares/auth.middleware';
import { validate } from '../../middlewares/validate.middleware';
import { param } from '../../lib/http';
import { getSellerShop } from '../../lib/shopAccess';
import { ApiError } from '../../utils/ApiError';
import { asyncHandler } from '../../utils/asyncHandler';
import { created, ok } from '../../utils/response';
import { evaluatePromo } from './promo.service';

const router = Router();
router.use(authenticate);

const promoSchema = z.object({
  code: z.string().min(3).max(30).transform((s) => s.trim().toUpperCase()),
  description: z.string().max(300).optional(),
  discountType: z.enum(['PERCENT', 'FLAT']),
  value: z.coerce.number().positive(),
  minOrderAmount: z.coerce.number().min(0).default(0),
  maxDiscount: z.coerce.number().positive().optional().nullable(),
  usageLimit: z.coerce.number().int().positive().optional().nullable(),
  perUserLimit: z.coerce.number().int().positive().default(1),
  isLoginPromo: z.boolean().default(false),
  validFrom: z.coerce.date(),
  validTo: z.coerce.date(),
  isActive: z.boolean().default(true),
}).refine((p) => p.validTo > p.validFrom, { message: 'End date must be after start date', path: ['validTo'] })
  .refine((p) => p.discountType === 'FLAT' || p.value <= 100, { message: 'Percent cannot exceed 100', path: ['value'] });

// Buyer: promos shown after login (not yet used up by this buyer)
router.get('/login', authorize(Role.BUYER), asyncHandler(async (req, res) => {
  const now = new Date();
  const promos = await prisma.promoCode.findMany({
    where: { isLoginPromo: true, isActive: true, validFrom: { lte: now }, validTo: { gte: now } },
    include: { _count: { select: { redemptions: { where: { userId: req.user!.id } } } }, shop: { select: { name: true, slug: true } } },
  });
  ok(res, promos.filter((p) => p._count.redemptions < p.perUserLimit).map(({ _count, ...p }) => p));
}));

// Buyer: validate a code against the current cart
router.post('/apply', authorize(Role.BUYER), validate(z.object({ code: z.string().min(1) })), asyncHandler(async (req, res) => {
  const cart = await prisma.cart.findUnique({ where: { userId: req.user!.id }, include: { items: { include: { variant: { include: { product: true } } } } } });
  const subtotals: Record<string, number> = {};
  for (const i of cart?.items ?? []) subtotals[i.variant.product.shopId] = (subtotals[i.variant.product.shopId] ?? 0) + Number(i.variant.price) * i.quantity;
  const { promo, discount } = await evaluatePromo(req.body.code, req.user!.id, subtotals);
  ok(res, { code: promo.code, description: promo.description, discount }, `Code applied — you save ₹${discount}`);
}));

// Admin (platform) / seller (own shop) management
router.get('/', authorize(Role.SUPER_ADMIN, Role.SELLER), asyncHandler(async (req, res) => {
  const where: Prisma.PromoCodeWhereInput = req.user!.role === 'SELLER' ? { shop: { ownerId: req.user!.id } } : {};
  ok(res, await prisma.promoCode.findMany({ where, orderBy: { createdAt: 'desc' }, include: { shop: { select: { name: true } } } }));
}));

router.post('/', authorize(Role.SUPER_ADMIN, Role.SELLER), validate(promoSchema), asyncHandler(async (req, res) => {
  const shopId = req.user!.role === 'SELLER' ? (await getSellerShop(req.user!.id)).id : null;
  created(res, await prisma.promoCode.create({ data: { ...req.body, shopId } }), 'Promo code created');
}));

const owned = async (id: string, user: { id: string; role: Role }) => {
  const promo = await prisma.promoCode.findUnique({ where: { id }, include: { shop: true } });
  if (!promo || (user.role === 'SELLER' && promo.shop?.ownerId !== user.id)) throw ApiError.notFound('Promo code not found');
  return promo;
};

router.patch('/:id', authorize(Role.SUPER_ADMIN, Role.SELLER), validate(promoSchema), asyncHandler(async (req, res) => {
  const promo = await owned(param(req, 'id'), req.user!);
  ok(res, await prisma.promoCode.update({ where: { id: promo.id }, data: req.body }), 'Promo code updated');
}));

router.delete('/:id', authorize(Role.SUPER_ADMIN, Role.SELLER), asyncHandler(async (req, res) => {
  const promo = await owned(param(req, 'id'), req.user!);
  if (promo.usedCount > 0) {
    await prisma.promoCode.update({ where: { id: promo.id }, data: { isActive: false } });
    return ok(res, null, 'Promo code has been used, so it was deactivated instead');
  }
  await prisma.promoCode.delete({ where: { id: promo.id } });
  ok(res, null, 'Promo code deleted');
}));

export default router;
