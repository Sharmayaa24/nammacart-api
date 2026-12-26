import { Router } from 'express';
import { Role } from '@prisma/client';
import { prisma } from '../../config/database';
import { BUSINESS } from '../../constants/business';
import { authenticate, authorize } from '../../middlewares/auth.middleware';
import { asyncHandler } from '../../utils/asyncHandler';
import { getPagination, paged } from '../../utils/pagination';
import { ok } from '../../utils/response';
import { pointsBalance } from './points.service';

const router = Router();
router.use(authenticate);

router.get('/me', authorize(Role.BUYER), asyncHandler(async (req, res) => {
  const [user, balance, history, referred] = await Promise.all([
    prisma.user.findUniqueOrThrow({ where: { id: req.user!.id }, select: { referralCode: true } }),
    pointsBalance(req.user!.id),
    prisma.referralPoint.findMany({ where: { userId: req.user!.id }, orderBy: { createdAt: 'desc' }, take: 100 }),
    prisma.user.count({ where: { referredById: req.user!.id } }),
  ]);
  ok(res, { referralCode: user.referralCode, balance, referredCount: referred, history, rules: BUSINESS });
}));

// Admin: full ledger
router.get('/', authorize(Role.SUPER_ADMIN), asyncHandler(async (req, res) => {
  const { page, limit, skip } = getPagination(req);
  const [items, total, issued, redeemed] = await Promise.all([
    prisma.referralPoint.findMany({ skip, take: limit, orderBy: { createdAt: 'desc' }, include: { user: { select: { name: true, email: true } } } }),
    prisma.referralPoint.count(),
    prisma.referralPoint.aggregate({ _sum: { points: true }, where: { points: { gt: 0 } } }),
    prisma.referralPoint.aggregate({ _sum: { points: true }, where: { points: { lt: 0 } } }),
  ]);
  ok(res, { ...paged(items, total, page, limit), totals: { issued: issued._sum.points ?? 0, redeemed: Math.abs(redeemed._sum.points ?? 0) } });
}));

export default router;
