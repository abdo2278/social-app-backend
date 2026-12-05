import type { Request, Response } from 'express';
import { AppError } from '../../common/errors/AppError';
import * as authService from './auth.service';
import type {
  ForgotPasswordBody,
  LoginBody,
  RefreshTokenBody,
  RegisterBody,
  ResetPasswordBody,
  VerifyEmailBody,
} from './auth.validation';
import type { AuthUser, SessionMeta, TokenPair } from './auth.types';

/** Controllers stay thin: translate HTTP in, call the service, shape HTTP out. */

function sessionMeta(req: Request): SessionMeta {
  return { ip: req.ip, userAgent: req.get('user-agent') };
}

function tokenResponse(pair: TokenPair) {
  return {
    tokenType: 'Bearer',
    accessToken: pair.accessToken,
    accessTokenExpiresIn: pair.accessTokenExpiresIn,
    refreshToken: pair.refreshToken,
    refreshTokenExpiresAt: pair.refreshTokenExpiresAt.toISOString(),
  };
}

function currentUser(req: Request): AuthUser {
  if (!req.user) throw AppError.unauthorized('UNAUTHORIZED', 'Authentication required');
  return req.user;
}

export async function register(req: Request, res: Response): Promise<void> {
  const body = req.body as RegisterBody;
  await authService.register({ email: body.email, password: body.password });

  // Same answer for a new address, an existing one and an unverified one.
  res.status(202).json({
    message: 'If that address can be registered, a verification code is on its way.',
  });
}

export async function verifyEmail(req: Request, res: Response): Promise<void> {
  const body = req.body as VerifyEmailBody;
  await authService.verifyEmail({ email: body.email, code: body.code });
  res.status(200).json({ message: 'Email verified. You can now sign in.' });
}

export async function login(req: Request, res: Response): Promise<void> {
  const body = req.body as LoginBody;
  const pair = await authService.login({ email: body.email, password: body.password }, sessionMeta(req));
  res.status(200).json(tokenResponse(pair));
}

export async function refresh(req: Request, res: Response): Promise<void> {
  const body = req.body as RefreshTokenBody;
  const pair = await authService.refresh({ refreshToken: body.refreshToken }, sessionMeta(req));
  res.status(200).json(tokenResponse(pair));
}

export async function logout(req: Request, res: Response): Promise<void> {
  const body = req.body as RefreshTokenBody;
  await authService.logout({ refreshToken: body.refreshToken });
  res.status(204).send();
}

export async function logoutAll(req: Request, res: Response): Promise<void> {
  await authService.logoutAll(currentUser(req).id);
  res.status(204).send();
}

export async function forgotPassword(req: Request, res: Response): Promise<void> {
  const body = req.body as ForgotPasswordBody;
  await authService.forgotPassword({ email: body.email });
  res.status(202).json({
    message: 'If an account exists for that address, a reset code is on its way.',
  });
}

export async function resetPassword(req: Request, res: Response): Promise<void> {
  const body = req.body as ResetPasswordBody;
  await authService.resetPassword({ email: body.email, code: body.code, password: body.password });
  res.status(200).json({ message: 'Password updated. Sign in with your new password.' });
}

export async function me(req: Request, res: Response): Promise<void> {
  const user = await authService.getCurrentUser(currentUser(req).id);
  res.status(200).json({ user });
}
