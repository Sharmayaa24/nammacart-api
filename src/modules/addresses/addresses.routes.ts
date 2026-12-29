import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../../config/database';
import { authenticate } from '../../middlewares/auth.middleware';
import { validate } from '../../middlewares/validate.middleware';
import { param } from '../../lib/http';
import { ApiError } from '../../utils/ApiError';
import { asyncHandler } from '../../utils/asyncHandler';
import { created, ok } from '../../utils/response';

const router = Router();
router.use(authenticate);

const addressSchema = z.object({
  label: z.string().max(40).default('Home'),
  fullName: z.string().min(2).max(120),
  phone: z.string().min(10).max(20),
  line1: z.string().min(3),
  line2: z.string().optional(),
  city: z.string().min(2),
  state: z.string().min(2),
  pincode: z.string().regex(/^\d{6}$/, 'Pincode must be 6 digits'),
  isDefault: z.boolean().default(false),
});

router.get('/', asyncHandler(async (req, res) =>
  ok(res, await prisma.address.findMany({ where: { userId: req.user!.id }, orderBy: [{ isDefault: 'desc' }, { createdAt: 'desc' }] }))));

router.post('/', validate(addressSchema), asyncHandler(async (req, res) => {
  const userId = req.user!.id;
  const count = await prisma.address.count({ where: { userId } });
  const isDefault = req.body.isDefault || count === 0;
  const address = await prisma.$transaction(async (tx) => {
    if (isDefault) await tx.address.updateMany({ where: { userId }, data: { isDefault: false } });
    return tx.address.create({ data: { ...req.body, isDefault, userId } });
  });
  created(res, address, 'Address saved');
}));

router.patch('/:id', validate(addressSchema.partial()), asyncHandler(async (req, res) => {
  const userId = req.user!.id;
  const existing = await prisma.address.findFirst({ where: { id: param(req, 'id'), userId } });
  if (!existing) throw ApiError.notFound('Address not found');
  const address = await prisma.$transaction(async (tx) => {
    if (req.body.isDefault) await tx.address.updateMany({ where: { userId }, data: { isDefault: false } });
    return tx.address.update({ where: { id: existing.id }, data: req.body });
  });
  ok(res, address, 'Address updated');
}));

router.delete('/:id', asyncHandler(async (req, res) => {
  await prisma.address.deleteMany({ where: { id: param(req, 'id'), userId: req.user!.id } });
  ok(res, null, 'Address deleted');
}));

export default router;
