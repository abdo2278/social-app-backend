import { z } from 'zod';
import { env } from '../../config/env';

/**
 * Every rule the API enforces on input lives here, so the controller and the
 * service can assume clean data.
 */
const email = z
  .string({ required_error: 'Email is required' })
  .trim()
  .toLowerCase()
  .min(3, 'Email is required')
  .max(254, 'Email is too long')
  .email('Enter a valid email address');

const password = z
  .string({ required_error: 'Password is required' })
  .min(env.passwordMinLength, `Password must be at least ${env.passwordMinLength} characters`)
  .max(128, 'Password must be at most 128 characters')
  .regex(/[A-Za-z]/, 'Password must contain at least one letter')
  .regex(/[0-9]/, 'Password must contain at least one number');

/** Login must not apply the password policy: old passwords may not satisfy it. */
const loginPassword = z
  .string({ required_error: 'Password is required' })
  .min(1, 'Password is required')
  .max(128, 'Password must be at most 128 characters');

const code = z
  .string({ required_error: 'Code is required' })
  .trim()
  .regex(/^\d{6}$/, 'Enter the 6-digit code');

const refreshToken = z
  .string({ required_error: 'Refresh token is required' })
  .min(20, 'Refresh token is required')
  .max(4096, 'Refresh token is too long');

export const registerSchema = z.object({ email, password });

export const loginSchema = z.object({ email, password: loginPassword });

export const verifyEmailSchema = z.object({ email, code });

export const forgotPasswordSchema = z.object({ email });

export const resetPasswordSchema = z.object({ email, code, password });

export const refreshTokenSchema = z.object({ refreshToken });

export type RegisterBody = z.infer<typeof registerSchema>;
export type LoginBody = z.infer<typeof loginSchema>;
export type VerifyEmailBody = z.infer<typeof verifyEmailSchema>;
export type ForgotPasswordBody = z.infer<typeof forgotPasswordSchema>;
export type ResetPasswordBody = z.infer<typeof resetPasswordSchema>;
export type RefreshTokenBody = z.infer<typeof refreshTokenSchema>;
