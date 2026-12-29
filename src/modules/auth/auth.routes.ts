import { Router } from 'express';
import { asyncHandler } from '../../utils/asyncHandler';
import { authenticate, sessionAuth } from '../../middlewares/auth.middleware';
import { authLimiter } from '../../middlewares/rateLimit.middleware';
import { validate } from '../../middlewares/validate.middleware';
import * as c from './auth.controller';
import { loginSchema, refreshSchema, registerBuyerSchema, registerSellerSchema } from './auth.validation';

const router = Router();

router.post('/register', authLimiter, validate(registerBuyerSchema), asyncHandler(c.registerBuyer));
router.post('/register/seller', authLimiter, validate(registerSellerSchema), asyncHandler(c.registerSeller));
router.post('/login', authLimiter, validate(loginSchema), asyncHandler(c.login));
// Explicit refresh: clients call this shortly before the 30-second access token expires.
// The refresh token comes from the httpOnly cookie (or the body for non-browser clients) and is rotated.
router.post('/refresh', validate(refreshSchema), asyncHandler(c.refresh));
router.post('/logout', validate(refreshSchema), asyncHandler(c.logout));
router.get('/me', authenticate, asyncHandler(c.me));
// page load: who is logged in? Restores an expired access token from the refresh cookie.
router.get('/session', sessionAuth, asyncHandler(c.session));

export default router;
