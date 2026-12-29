import { Router } from 'express';
import { Role } from '@prisma/client';
import { z } from 'zod';
import { prisma } from '../../config/database';
import { asyncHandler } from '../../utils/asyncHandler';
import { authenticate, authorize } from '../../middlewares/auth.middleware';
import { validate } from '../../middlewares/validate.middleware';
import { param } from '../../lib/http';
import { ApiError } from '../../utils/ApiError';
import { created, ok } from '../../utils/response';
import { slugify } from '../../utils/slugify';

const router = Router();

const categorySchema = z.object({
  name: z.string().min(2).max(120),
  parentId: z.string().uuid().optional().nullable().or(z.literal('')).transform((v) => v || null),
  imageUrl: z.string().url().optional().nullable().or(z.literal('')).transform((v) => v || null),
  translations: z.record(z.string(), z.string()).optional(),
  sortOrder: z.coerce.number().int().optional(),
  isActive: z.boolean().optional(),
});

// Public: category tree (top level with children)
router.get('/', asyncHandler(async (_req, res) => {
  ok(res, await prisma.category.findMany({
    where: { isActive: true, parentId: null },
    orderBy: { sortOrder: 'asc' },
    include: { children: { where: { isActive: true }, orderBy: { sortOrder: 'asc' } } },
  }));
}));

// Flat list (for selects) incl. inactive, with product counts
router.get('/all', authenticate, authorize(Role.SUPER_ADMIN, Role.SELLER), asyncHandler(async (_req, res) => {
  ok(res, await prisma.category.findMany({
    orderBy: [{ parentId: { sort: 'asc', nulls: 'first' } }, { sortOrder: 'asc' }],
    include: { parent: { select: { name: true } }, _count: { select: { products: true, children: true } } },
  }));
}));

router.post('/', authenticate, authorize(Role.SUPER_ADMIN), validate(categorySchema), asyncHandler(async (req, res) => {
  let slug = slugify(req.body.name);
  if (await prisma.category.findUnique({ where: { slug } })) slug = `${slug}-${Date.now().toString(36)}`;
  created(res, await prisma.category.create({ data: { ...req.body, slug } }), 'Category created');
}));

router.patch('/:id', authenticate, authorize(Role.SUPER_ADMIN), validate(categorySchema.partial()), asyncHandler(async (req, res) => {
  if (req.body.parentId === param(req, 'id')) throw ApiError.badRequest('A category cannot be its own parent');
  ok(res, await prisma.category.update({ where: { id: param(req, 'id') }, data: req.body }), 'Category updated');
}));

router.delete('/:id', authenticate, authorize(Role.SUPER_ADMIN), asyncHandler(async (req, res) => {
  const id = param(req, 'id');
  const [products, children] = await Promise.all([prisma.product.count({ where: { categoryId: id } }), prisma.category.count({ where: { parentId: id } })]);
  if (products || children) {
    await prisma.category.update({ where: { id }, data: { isActive: false } });
    return ok(res, null, 'Category is in use, so it was hidden instead');
  }
  await prisma.category.delete({ where: { id } });
  ok(res, null, 'Category deleted');
}));

export default router;
