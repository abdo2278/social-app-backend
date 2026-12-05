import type { RequestHandler } from 'express';
import { asyncHandler } from '../../common/utils/asyncHandler';
import { AppError } from '../../common/errors/AppError';
import { User } from './auth.model';
import { verifyAccessToken } from './auth.tokens';

/**
 * Requires a valid access token in `Authorization: Bearer <token>`.
 *
 * The user is re-read from the database so a deleted account stops working
 * immediately, even while its access token has not expired yet.
 */
export const requireAuth: RequestHandler = asyncHandler(async (req, _res, next) => {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) {
    throw AppError.unauthorized('UNAUTHORIZED', 'Authentication required');
  }

  const token = header.slice('Bearer '.length).trim();
  if (token.length === 0) {
    throw AppError.unauthorized('UNAUTHORIZED', 'Authentication required');
  }

  const payload = verifyAccessToken(token);
  const user = await User.findById(payload.sub);
  if (!user) throw AppError.unauthorized('UNAUTHORIZED', 'Authentication required');

  req.user = {
    id: String(user._id),
    email: user.email,
    role: user.role,
    isEmailVerified: user.isEmailVerified,
  };
  next();
});
