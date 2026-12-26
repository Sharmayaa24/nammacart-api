import { Router } from 'express';
import { Role } from '@prisma/client';
import { prisma } from '../../config/database';
import { authenticate, authorize } from '../../middlewares/auth.middleware';
import { param } from '../../lib/http';
import { asyncHandler } from '../../utils/asyncHandler';
import { ok } from '../../utils/response';

const router = Router();
router.use(authenticate, authorize(Role.BUYER));

router.get('/', asyncHandler(async (req, res) => {
  const items = await prisma.wishlistItem.findMany({
    where: { userId: req.user!.id },
    orderBy: { createdAt: 'desc' },
    include: {
      product: {
        include: {
          images: { take: 1, orderBy: { sortOrder: 'asc' } },
          variants: { where: { isActive: true }, take: 1, orderBy: { price: 'asc' } },
          shop: { select: { id: true, name: true, slug: true } },
        },
      },
    },
  });
  ok(res, items.map((i) => i.product));
}));

router.get('/ids', asyncHandler(async (req, res) => {
  const items = await prisma.wishlistItem.findMany({ where: { userId: req.user!.id }, select: { productId: true } });
  ok(res, items.map((i) => i.productId));
}));

router.post('/:productId', asyncHandler(async (req, res) => {
  const productId = param(req, 'productId');
  await prisma.wishlistItem.upsert({
    where: { userId_productId: { userId: req.user!.id, productId } },
    update: {},
    create: { userId: req.user!.id, productId },
  });
  ok(res, { productId, saved: true }, 'Saved to wishlist');
}));

router.delete('/:productId', asyncHandler(async (req, res) => {
  await prisma.wishlistItem.deleteMany({ where: { userId: req.user!.id, productId: param(req, 'productId') } });
  ok(res, { productId: param(req, 'productId'), saved: false }, 'Removed from wishlist');
}));

export default router;
