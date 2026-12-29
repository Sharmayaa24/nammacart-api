import { Router } from 'express';
import { Prisma, Role, UserStatus } from '@prisma/client';
import { z } from 'zod';
import { prisma } from '../../config/database';
import { asyncHandler } from '../../utils/asyncHandler';
import { authenticate, authorize } from '../../middlewares/auth.middleware';
import { validate } from '../../middlewares/validate.middleware';
import { getPagination, paged } from '../../utils/pagination';
import { ok } from '../../utils/response';
import { publicUser } from '../auth/auth.service';

const router = Router();

const updateProfileSchema = z.object({
  name: z.string().min(2).max(120).optional(),
  phone: z.string().min(10).max(20).optional(),
  avatarUrl: z.string().url().optional(),
  preferredLanguage: z.string().max(8).optional(),
});

router.patch('/me', authenticate, validate(updateProfileSchema), asyncHandler(async (req, res) => {
  const user = await prisma.user.update({ where: { id: req.user!.id }, data: req.body });
  ok(res, publicUser(user), 'Profile updated');
}));

// Super admin: list users by role (?role=SELLER|BUYER)
router.get('/', authenticate, authorize(Role.SUPER_ADMIN), asyncHandler(async (req, res) => {
  const { page, limit, skip } = getPagination(req);
  const where: Prisma.UserWhereInput = {
    ...(req.query.role && { role: req.query.role as Role }),
    ...(req.query.status && { status: req.query.status as UserStatus }),
  };
  const [items, total] = await Promise.all([
    prisma.user.findMany({ where, skip, take: limit, orderBy: { createdAt: 'desc' } }),
    prisma.user.count({ where }),
  ]);
  ok(res, paged(items.map(publicUser), total, page, limit));
}));

router.patch('/:id/status', authenticate, authorize(Role.SUPER_ADMIN),
  validate(z.object({ status: z.enum(['ACTIVE', 'PENDING', 'SUSPENDED']) })),
  asyncHandler(async (req, res) => {
    const user = await prisma.user.update({ where: { id: req.params.id as string }, data: { status: req.body.status } });
    ok(res, publicUser(user), 'User status updated');
  }));

export default router;
