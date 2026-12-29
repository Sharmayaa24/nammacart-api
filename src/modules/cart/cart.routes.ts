import { Router } from 'express';
import { Role } from '@prisma/client';
import { z } from 'zod';
import { prisma } from '../../config/database';
import { authenticate, authorize } from '../../middlewares/auth.middleware';
import { validate } from '../../middlewares/validate.middleware';
import { param } from '../../lib/http';
import { ApiError } from '../../utils/ApiError';
import { asyncHandler } from '../../utils/asyncHandler';
import { ok } from '../../utils/response';

const router = Router();
router.use(authenticate, authorize(Role.BUYER));

const cartInclude = {
  items: {
    orderBy: { createdAt: 'asc' as const },
    include: {
      variant: {
        include: {
          product: {
            select: {
              id: true, name: true, slug: true, status: true,
              images: { take: 1, orderBy: { sortOrder: 'asc' as const }, select: { url: true } },
              shop: { select: { id: true, name: true, slug: true, status: true } },
            },
          },
        },
      },
    },
  },
};

const getCart = async (userId: string) => {
  const cart = await prisma.cart.upsert({ where: { userId }, update: {}, create: { userId }, include: cartInclude });
  const lines = cart.items.map((i) => ({
    id: i.id,
    quantity: i.quantity,
    variantId: i.variantId,
    variantName: i.variant.name,
    price: Number(i.variant.price),
    mrp: Number(i.variant.mrp),
    stock: i.variant.stock,
    product: { id: i.variant.product.id, name: i.variant.product.name, slug: i.variant.product.slug, imageUrl: i.variant.product.images[0]?.url ?? null },
    shop: i.variant.product.shop,
    available: i.variant.isActive && i.variant.product.status === 'ACTIVE' && i.variant.product.shop.status === 'APPROVED' && i.variant.stock >= i.quantity,
  }));
  return { id: cart.id, lines, subtotal: lines.reduce((s, l) => s + l.price * l.quantity, 0), count: lines.reduce((s, l) => s + l.quantity, 0) };
};

router.get('/', asyncHandler(async (req, res) => ok(res, await getCart(req.user!.id))));

const addSchema = z.object({ variantId: z.string().uuid(), quantity: z.number().int().min(1).max(100).default(1) });

router.post('/items', validate(addSchema), asyncHandler(async (req, res) => {
  const variant = await prisma.productVariant.findUnique({ where: { id: req.body.variantId } });
  if (!variant || !variant.isActive) throw ApiError.notFound('Product variant not found');
  const cart = await prisma.cart.upsert({ where: { userId: req.user!.id }, update: {}, create: { userId: req.user!.id } });
  const existing = await prisma.cartItem.findUnique({ where: { cartId_variantId: { cartId: cart.id, variantId: variant.id } } });
  const quantity = Math.min((existing?.quantity ?? 0) + req.body.quantity, variant.stock);
  if (quantity < 1) throw ApiError.badRequest('Out of stock');
  await prisma.cartItem.upsert({
    where: { cartId_variantId: { cartId: cart.id, variantId: variant.id } },
    update: { quantity },
    create: { cartId: cart.id, variantId: variant.id, quantity },
  });
  ok(res, await getCart(req.user!.id), 'Added to cart');
}));

/** Merge a guest (local) cart after login */
router.post('/merge', validate(z.object({ items: z.array(addSchema).max(100) })), asyncHandler(async (req, res) => {
  const cart = await prisma.cart.upsert({ where: { userId: req.user!.id }, update: {}, create: { userId: req.user!.id } });
  for (const item of req.body.items as z.infer<typeof addSchema>[]) {
    const variant = await prisma.productVariant.findUnique({ where: { id: item.variantId } });
    if (!variant || !variant.isActive || variant.stock < 1) continue;
    const existing = await prisma.cartItem.findUnique({ where: { cartId_variantId: { cartId: cart.id, variantId: variant.id } } });
    const quantity = Math.min((existing?.quantity ?? 0) + item.quantity, variant.stock);
    await prisma.cartItem.upsert({
      where: { cartId_variantId: { cartId: cart.id, variantId: variant.id } },
      update: { quantity },
      create: { cartId: cart.id, variantId: variant.id, quantity },
    });
  }
  ok(res, await getCart(req.user!.id), 'Cart merged');
}));

router.patch('/items/:id', validate(z.object({ quantity: z.number().int().min(1).max(100) })), asyncHandler(async (req, res) => {
  const item = await prisma.cartItem.findFirst({ where: { id: param(req, 'id'), cart: { userId: req.user!.id } }, include: { variant: true } });
  if (!item) throw ApiError.notFound('Cart item not found');
  await prisma.cartItem.update({ where: { id: item.id }, data: { quantity: Math.min(req.body.quantity, item.variant.stock) } });
  ok(res, await getCart(req.user!.id));
}));

router.delete('/items/:id', asyncHandler(async (req, res) => {
  await prisma.cartItem.deleteMany({ where: { id: param(req, 'id'), cart: { userId: req.user!.id } } });
  ok(res, await getCart(req.user!.id), 'Removed');
}));

router.delete('/', asyncHandler(async (req, res) => {
  await prisma.cartItem.deleteMany({ where: { cart: { userId: req.user!.id } } });
  ok(res, await getCart(req.user!.id), 'Cart cleared');
}));

export default router;
