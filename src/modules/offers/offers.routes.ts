import { Router } from 'express';
import { Prisma, Role } from '@prisma/client';
import { z } from 'zod';
import { prisma } from '../../config/database';
import { authenticate, authorize } from '../../middlewares/auth.middleware';
import { validate } from '../../middlewares/validate.middleware';
import { param, q } from '../../lib/http';
import { getSellerShop } from '../../lib/shopAccess';
import { ApiError } from '../../utils/ApiError';
import { asyncHandler } from '../../utils/asyncHandler';
import { created, ok } from '../../utils/response';

const router = Router();

const offerSchema = z.object({
  title: z.string().min(3).max(150),
  description: z.string().max(1000).optional(),
  bannerUrl: z.string().url().optional().or(z.literal('')),
  discountType: z.enum(['PERCENT', 'FLAT']),
  value: z.coerce.number().positive(),
  productId: z.string().uuid().optional().or(z.literal('')),
  categoryId: z.string().uuid().optional().or(z.literal('')),
  startsAt: z.coerce.date(),
  endsAt: z.coerce.date(),
  isActive: z.boolean().default(true),
}).refine((o) => o.endsAt > o.startsAt, { message: 'End date must be after start date', path: ['endsAt'] });

const clean = (b: Record<string, unknown>) => Object.fromEntries(Object.entries(b).map(([k, v]) => [k, v === '' ? null : v]));

const include = {
  shop: { select: { id: true, name: true, slug: true } },
  product: { select: { id: true, name: true, slug: true, shop: { select: { slug: true } }, images: { take: 1, select: { url: true } }, variants: { take: 1, orderBy: { price: 'asc' as const }, select: { price: true, mrp: true } } } },
  category: { select: { id: true, name: true, slug: true } },
} satisfies Prisma.OfferInclude;

// Public: today's live offers (?shop=slug)
router.get('/today', asyncHandler(async (req, res) => {
  const now = new Date();
  const shop = q(req, 'shop');
  ok(res, await prisma.offer.findMany({
    where: { isActive: true, startsAt: { lte: now }, endsAt: { gte: now }, ...(shop && { shop: { slug: shop } }) },
    orderBy: [{ value: 'desc' }], take: 50, include,
  }));
}));

// Admin: platform offers (all) · Seller: own shop offers
router.get('/', authenticate, authorize(Role.SUPER_ADMIN, Role.SELLER), asyncHandler(async (req, res) => {
  const where: Prisma.OfferWhereInput = req.user!.role === 'SELLER' ? { shop: { ownerId: req.user!.id } } : {};
  ok(res, await prisma.offer.findMany({ where, orderBy: { startsAt: 'desc' }, include }));
}));

router.post('/', authenticate, authorize(Role.SUPER_ADMIN, Role.SELLER), validate(offerSchema), asyncHandler(async (req, res) => {
  const shopId = req.user!.role === 'SELLER' ? (await getSellerShop(req.user!.id)).id : null;
  created(res, await prisma.offer.create({ data: { ...(clean(req.body) as Prisma.OfferUncheckedCreateInput), shopId }, include }), 'Offer created');
}));

const owned = async (id: string, user: { id: string; role: Role }) => {
  const offer = await prisma.offer.findUnique({ where: { id }, include: { shop: true } });
  if (!offer) throw ApiError.notFound('Offer not found');
  if (user.role === 'SELLER' && offer.shop?.ownerId !== user.id) throw ApiError.notFound('Offer not found');
  return offer;
};

router.patch('/:id', authenticate, authorize(Role.SUPER_ADMIN, Role.SELLER), validate(offerSchema), asyncHandler(async (req, res) => {
  const offer = await owned(param(req, 'id'), req.user!);
  ok(res, await prisma.offer.update({ where: { id: offer.id }, data: clean(req.body) as Prisma.OfferUncheckedUpdateInput, include }), 'Offer updated');
}));

router.delete('/:id', authenticate, authorize(Role.SUPER_ADMIN, Role.SELLER), asyncHandler(async (req, res) => {
  const offer = await owned(param(req, 'id'), req.user!);
  await prisma.offer.delete({ where: { id: offer.id } });
  ok(res, null, 'Offer deleted');
}));

export default router;
