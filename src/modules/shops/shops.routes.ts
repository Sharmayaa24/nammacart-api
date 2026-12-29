import { Router } from 'express';
import { Role } from '@prisma/client';
import { asyncHandler } from '../../utils/asyncHandler';
import { authenticate, authorize } from '../../middlewares/auth.middleware';
import { validate } from '../../middlewares/validate.middleware';
import * as c from './shops.controller';
import { shopStatusSchema, updateShopSchema } from './shops.validation';

const router = Router();

// Seller
router.get('/me/list', authenticate, authorize(Role.SELLER), asyncHandler(c.listMine));
router.patch('/me/:id', authenticate, authorize(Role.SELLER), validate(updateShopSchema), asyncHandler(c.updateMine));

// Super admin
router.get('/admin/all', authenticate, authorize(Role.SUPER_ADMIN), asyncHandler(c.listAll));
router.patch('/admin/:id/status', authenticate, authorize(Role.SUPER_ADMIN), validate(shopStatusSchema), asyncHandler(c.setStatus));

// Public storefront
router.get('/', asyncHandler(c.listPublic));
router.get('/:slug', asyncHandler(c.getBySlug));

export default router;
