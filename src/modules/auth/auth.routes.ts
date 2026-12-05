import { Router } from 'express';
import { env } from '../../config/env';
import { asyncHandler } from '../../common/utils/asyncHandler';
import { validate } from '../../common/middleware/validate';
import { createRateLimiter } from '../../common/middleware/rateLimit';
import * as authController from './auth.controller';
import { requireAuth } from './auth.middleware';
import {
  forgotPasswordSchema,
  loginSchema,
  refreshTokenSchema,
  registerSchema,
  resetPasswordSchema,
  verifyEmailSchema,
} from './auth.validation';

/**
 * Mount this router wherever the host app wants, for example `app.use('/auth', authRouter)`.
 * It only depends on the pieces inside `src/modules/auth`.
 */
export const authRouter = Router();

// Credential endpoints get a tighter budget than the rest of the API.
const authLimiter = createRateLimiter({
  windowMinutes: env.rateLimitWindowMinutes,
  max: env.authRateLimitMax,
  message: 'Too many attempts. Please wait a few minutes and try again.',
});

// Refresh is called often by healthy clients, so it gets the general budget.
const refreshLimiter = createRateLimiter({
  windowMinutes: env.rateLimitWindowMinutes,
  max: env.rateLimitMax,
});

authRouter.post('/register', authLimiter, validate({ body: registerSchema }), asyncHandler(authController.register));
authRouter.post('/verify-email', authLimiter, validate({ body: verifyEmailSchema }), asyncHandler(authController.verifyEmail));
authRouter.post('/login', authLimiter, validate({ body: loginSchema }), asyncHandler(authController.login));
authRouter.post('/refresh', refreshLimiter, validate({ body: refreshTokenSchema }), asyncHandler(authController.refresh));
authRouter.post('/logout', refreshLimiter, validate({ body: refreshTokenSchema }), asyncHandler(authController.logout));
authRouter.post('/logout-all', requireAuth, asyncHandler(authController.logoutAll));
authRouter.post('/forgot-password', authLimiter, validate({ body: forgotPasswordSchema }), asyncHandler(authController.forgotPassword));
authRouter.post('/reset-password', authLimiter, validate({ body: resetPasswordSchema }), asyncHandler(authController.resetPassword));
authRouter.get('/me', requireAuth, asyncHandler(authController.me));
