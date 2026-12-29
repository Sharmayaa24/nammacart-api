import { Router } from 'express';
import { Prisma, Role } from '@prisma/client';
import { z } from 'zod';
import { prisma } from '../../config/database';
import { notify } from '../../lib/notify';
import { authenticate, authorize } from '../../middlewares/auth.middleware';
import { validate } from '../../middlewares/validate.middleware';
import { param } from '../../lib/http';
import { ApiError } from '../../utils/ApiError';
import { asyncHandler } from '../../utils/asyncHandler';
import { getPagination, paged } from '../../utils/pagination';
import { created, ok } from '../../utils/response';

const router = Router();

async function refreshRating(productId: string, tx: Prisma.TransactionClient | typeof prisma = prisma) {
  const agg = await tx.review.aggregate({ where: { productId, isVisible: true }, _avg: { rating: true }, _count: true });
  await tx.product.update({ where: { id: productId }, data: { ratingAvg: agg._avg.rating ?? 0, ratingCount: agg._count } });
}

// Public
router.get('/product/:productId', asyncHandler(async (req, res) => {
  const productId = param(req, 'productId');
  const [reviews, dist] = await Promise.all([
    prisma.review.findMany({ where: { productId, isVisible: true }, orderBy: { createdAt: 'desc' }, take: 50, include: { user: { select: { name: true } } } }),
    prisma.review.groupBy({ by: ['rating'], where: { productId, isVisible: true }, _count: true }),
  ]);
  ok(res, { reviews, distribution: Object.fromEntries(dist.map((d) => [d.rating, d._count])) });
}));

// Buyer — only after a delivered order containing the product
router.post('/', authenticate, authorize(Role.BUYER),
  validate(z.object({ productId: z.string().uuid(), rating: z.number().int().min(1).max(5), title: z.string().max(150).optional(), comment: z.string().max(2000).optional() })),
  asyncHandler(async (req, res) => {
    const bought = await prisma.orderItem.count({ where: { variant: { productId: req.body.productId }, order: { buyerId: req.user!.id, status: 'DELIVERED' } } });
    if (!bought) throw ApiError.forbidden('You can review products after they are delivered to you');
    const review = await prisma.$transaction(async (tx) => {
      const r = await tx.review.upsert({
        where: { productId_userId: { productId: req.body.productId, userId: req.user!.id } },
        update: { rating: req.body.rating, title: req.body.title, comment: req.body.comment },
        create: { ...req.body, userId: req.user!.id },
      });
      await refreshRating(req.body.productId, tx);
      return r;
    });
    const product = await prisma.product.findUnique({ where: { id: req.body.productId }, select: { name: true, shop: { select: { ownerId: true } } } });
    if (product) await notify(product.shop.ownerId, 'REVIEW', `New ${req.body.rating}★ review`, `${product.name}${req.body.title ? ` · “${req.body.title}”` : ''}`, { productId: req.body.productId, reviewId: review.id });
    created(res, review, 'Thanks for your review');
  }));

// Seller (own products) / admin (all) — moderation list
router.get('/', authenticate, authorize(Role.SELLER, Role.SUPER_ADMIN), asyncHandler(async (req, res) => {
  const { page, limit, skip } = getPagination(req);
  const where: Prisma.ReviewWhereInput = req.user!.role === 'SELLER' ? { product: { shop: { ownerId: req.user!.id } } } : {};
  const [items, total] = await Promise.all([
    prisma.review.findMany({ where, skip, take: limit, orderBy: { createdAt: 'desc' }, include: { user: { select: { name: true } }, product: { select: { name: true, shop: { select: { name: true } } } } } }),
    prisma.review.count({ where }),
  ]);
  ok(res, paged(items, total, page, limit));
}));

router.patch('/:id/visibility', authenticate, authorize(Role.SUPER_ADMIN), validate(z.object({ isVisible: z.boolean() })),
  asyncHandler(async (req, res) => {
    const review = await prisma.review.update({ where: { id: param(req, 'id') }, data: { isVisible: req.body.isVisible } });
    await refreshRating(review.productId);
    ok(res, review, req.body.isVisible ? 'Review shown' : 'Review hidden');
  }));

export default router;
