import { Router } from 'express';
import { Role } from '@prisma/client';
import { z } from 'zod';
import { prisma } from '../../config/database';
import { notify } from '../../lib/notify';
import { asyncHandler } from '../../utils/asyncHandler';
import { authenticate, authorize } from '../../middlewares/auth.middleware';
import { validate } from '../../middlewares/validate.middleware';
import { param, q } from '../../lib/http';
import { getPagination } from '../../utils/pagination';
import { ok } from '../../utils/response';
import * as c from './products.controller';
import * as svc from './products.service';
import { createProductSchema, stockSchema, updateProductSchema } from './products.validation';

const router = Router();
const seller = [authenticate, authorize(Role.SELLER)];

// Seller
router.get('/seller/mine', ...seller, asyncHandler(c.listMine));
router.get('/seller/inventory', ...seller, asyncHandler(async (req, res) => ok(res, await svc.inventory(req.user!.id))));
router.patch('/seller/stock', ...seller, validate(stockSchema), asyncHandler(async (req, res) => {
  await svc.updateStock(req.user!.id, req.body.updates);
  ok(res, null, 'Stock updated');
}));
router.get('/seller/:id', ...seller, asyncHandler(async (req, res) => ok(res, await svc.getForSeller(req.user!.id, param(req, 'id')))));
router.post('/', ...seller, validate(createProductSchema), asyncHandler(c.create));
router.patch('/:id', ...seller, validate(updateProductSchema), asyncHandler(async (req, res) =>
  ok(res, await svc.update(req.user!.id, param(req, 'id'), req.body), 'Product updated')));
router.delete('/:id', ...seller, asyncHandler(async (req, res) => {
  const r = await svc.remove(req.user!.id, param(req, 'id'));
  ok(res, r, r.archived ? 'Product has orders, so it was archived' : 'Product deleted');
}));

// Admin
router.get('/admin/all', authenticate, authorize(Role.SUPER_ADMIN), asyncHandler(async (req, res) =>
  ok(res, await svc.listAll({ ...getPagination(req), q: q(req, 'q') }))));
router.patch('/admin/:id', authenticate, authorize(Role.SUPER_ADMIN),
  validate(z.object({ status: z.enum(['DRAFT', 'ACTIVE', 'INACTIVE', 'OUT_OF_STOCK']).optional(), isFeatured: z.boolean().optional() })),
  asyncHandler(async (req, res) => {
    const before = await prisma.product.findUnique({ where: { id: param(req, 'id') }, select: { status: true } });
    const product = await prisma.product.update({ where: { id: param(req, 'id') }, data: req.body, include: { shop: { select: { ownerId: true } } } });
    if (req.body.status && before && before.status !== req.body.status && ['INACTIVE', 'DRAFT'].includes(req.body.status)) {
      await notify(product.shop.ownerId, 'SHOP', 'Product hidden by NammaCart', `${product.name} is no longer visible to buyers. Message the NammaCart team for details.`, { productId: product.id });
    }
    if (req.body.isFeatured === true) await notify(product.shop.ownerId, 'SHOP', 'Product featured ⭐', `${product.name} is now featured on NammaCart`, { productId: product.id });
    const { shop: _shop, ...rest } = product;
    ok(res, rest, 'Product updated');
  }));

// Public
router.get('/', asyncHandler(c.list)); // ?q=&shop=&category=&featured=true&sort=&page=&limit=
router.get('/:shopSlug/:productSlug', asyncHandler(c.getOne));

export default router;
