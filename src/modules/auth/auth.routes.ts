import { Router } from 'express';
import { asyncHandler } from '../../utils/asyncHandler';
import { authenticate, optionalAuth } from '../../middlewares/auth.middleware';
import { authLimiter } from '../../middlewares/rateLimit.middleware';
import { validate } from '../../middlewares/validate.middleware';
import * as c from './auth.controller';
import { loginSchema, refreshSchema, registerBuyerSchema, registerSellerSchema } from './auth.validation';

const router = Router();

router.post('/register', authLimiter, validate(registerBuyerSchema), asyncHandler(c.registerBuyer));
router.post('/register/seller', authLimiter, validate(registerSellerSchema), asyncHandler(c.registerSeller));
router.post('/login', authLimiter, validate(loginSchema), asyncHandler(c.login));
// refresh token is read from the httpOnly cookie (or the body for non-browser clients)
router.post('/refresh', validate(refreshSchema), asyncHandler(c.refresh));
router.post('/logout', validate(refreshSchema), asyncHandler(c.logout));
router.get('/me', authenticate, asyncHandler(c.me));
// one call to validate the cookie session; silently refreshes expired access tokens
router.get('/session', optionalAuth, asyncHandler(c.session));

export default router;
