import argon2 from 'argon2';
import { Types } from 'mongoose';
import { env } from '../../config/env';
import { AppError } from '../../common/errors/AppError';
import { generateNumericCode, safeEqualHex, sha256 } from '../../common/utils/crypto';
import { logger } from '../../common/utils/logger';
import { User, toPublicUser, type PublicUser, type UserDocument } from './auth.model';
import { Otp, type OtpPurpose } from './otp.model';
import {
  createSession,
  revokeAllSessions,
  revokeSession,
  rotateSession,
  verifyRefreshTokenPayload,
} from './auth.tokens';
import type { SessionMeta, TokenPair } from './auth.types';
import { sendAccountExistsNotice, sendPasswordResetCode, sendVerificationCode } from './email/mailer';

/**
 * Argon2id parameters at the OWASP minimum recommendation (19 MiB, 2 passes,
 * one lane). Verification reads the parameters from the stored hash, so these
 * can be raised later without invalidating existing passwords.
 */
const ARGON2_OPTIONS: argon2.Options = {
  type: argon2.argon2id,
  memoryCost: 19_456,
  timeCost: 2,
  parallelism: 1,
};

/** One message for every login failure, so nothing reveals which part was wrong. */
const invalidCredentials = (): AppError =>
  AppError.unauthorized('INVALID_CREDENTIALS', 'Invalid email or password');

/** One message for every bad-code failure, so nothing reveals which part was wrong. */
const invalidCode = (): AppError => AppError.badRequest('INVALID_CODE', 'That code is invalid or has expired');

/**
 * A pre-computed hash used when no user matches, so a failed login costs the
 * same time whether or not the address is registered (no timing side channel).
 */
let decoyHash: Promise<string> | null = null;
function getDecoyHash(): Promise<string> {
  if (!decoyHash) decoyHash = argon2.hash('decoy-password-for-timing', ARGON2_OPTIONS);
  return decoyHash;
}

export interface RegisterInput {
  email: string;
  password: string;
}

/**
 * Register a new account.
 *
 * The controller always answers the same way, whether the address was new,
 * already registered or unverified, so this endpoint cannot be used to find out
 * which emails have accounts.
 */
export async function register(input: RegisterInput): Promise<void> {
  const email = input.email.trim().toLowerCase();
  const existing = await User.findOne({ email });

  if (existing) {
    if (existing.isEmailVerified) {
      // Let the real owner know without telling the caller anything.
      await sendAccountExistsNotice(email);
      return;
    }
    await issueCode(existing, 'email_verification', { respectCooldown: true });
    return;
  }

  const passwordHash = await argon2.hash(input.password, ARGON2_OPTIONS);

  let user: UserDocument;
  try {
    user = await User.create({ email, passwordHash });
  } catch (error) {
    // Two simultaneous registrations for one address: the unique index rejects
    // one. Treat it exactly like "already exists" and stay silent.
    if (typeof error === 'object' && error !== null && (error as { code?: unknown }).code === 11000) {
      return;
    }
    throw error;
  }

  await issueCode(user, 'email_verification');
}

interface IssueCodeOptions {
  respectCooldown?: boolean;
}

/** Create (or replace) the one-time code for a purpose and email it. */
async function issueCode(
  user: UserDocument,
  purpose: OtpPurpose,
  options: IssueCodeOptions = {},
): Promise<void> {
  const now = new Date();

  if (options.respectCooldown) {
    const current = await Otp.findOne({ user: user._id, purpose });
    if (current) {
      const nextAllowedAt = current.lastSentAt.getTime() + env.otpResendCooldownSeconds * 1000;
      if (now.getTime() < nextAllowedAt) {
        logger.debug('Skipped sending a code: resend cooldown still active');
        return;
      }
    }
  }

  const code = generateNumericCode(6);
  const expiresAt = new Date(now.getTime() + env.otpTtlMinutes * 60 * 1000);
  const update = {
    $set: {
      email: user.email,
      codeHash: sha256(code),
      expiresAt,
      attempts: 0,
      lastSentAt: now,
      consumedAt: null,
    },
  };

  try {
    await Otp.findOneAndUpdate({ user: user._id, purpose }, update, {
      upsert: true,
      new: true,
      setDefaultsOnInsert: true,
    });
  } catch (error) {
    // Two requests for the same user at once can both try to insert. The unique
    // index rejects the loser; updating the existing document is the right retry.
    const isDuplicate = typeof error === 'object' && error !== null && (error as { code?: unknown }).code === 11000;
    if (!isDuplicate) throw error;
    await Otp.updateOne({ user: user._id, purpose }, update);
  }

  if (purpose === 'email_verification') {
    await sendVerificationCode(user.email, code);
  } else {
    await sendPasswordResetCode(user.email, code);
  }
}

/** Check a submitted code and burn it. Every failure mode looks the same. */
async function consumeCode(user: UserDocument, purpose: OtpPurpose, code: string): Promise<void> {
  const record = await Otp.findOne({ user: user._id, purpose });
  if (!record || record.consumedAt !== null) throw invalidCode();

  if (record.expiresAt.getTime() <= Date.now()) {
    await record.deleteOne();
    throw invalidCode();
  }

  if (record.attempts >= env.otpMaxAttempts) {
    throw AppError.tooManyRequests('CODE_ATTEMPTS_EXCEEDED', 'Too many incorrect attempts. Request a new code.');
  }

  if (!safeEqualHex(record.codeHash, sha256(code))) {
    record.attempts += 1;
    await record.save();
    throw invalidCode();
  }

  record.consumedAt = new Date();
  await record.save();
}

export interface VerifyEmailInput {
  email: string;
  code: string;
}

export async function verifyEmail(input: VerifyEmailInput): Promise<void> {
  const user = await User.findOne({ email: input.email.trim().toLowerCase() });
  if (!user) throw invalidCode();

  // Verifying twice is harmless, and makes retries after a lost response safe.
  if (user.isEmailVerified) return;

  await consumeCode(user, 'email_verification', input.code);
  user.isEmailVerified = true;
  await user.save();
}

export interface LoginInput {
  email: string;
  password: string;
}

export async function login(input: LoginInput, meta: SessionMeta): Promise<TokenPair> {
  const user = await User.findOne({ email: input.email.trim().toLowerCase() }).select('+passwordHash');

  if (!user || !user.passwordHash) {
    await argon2.verify(await getDecoyHash(), input.password).catch(() => false);
    throw invalidCredentials();
  }

  const passwordMatches = await argon2.verify(user.passwordHash, input.password).catch(() => false);
  if (!passwordMatches) throw invalidCredentials();

  if (!user.isEmailVerified) {
    throw AppError.forbidden('EMAIL_NOT_VERIFIED', 'Verify your email address before signing in');
  }

  return createSession({ id: String(user._id), role: user.role }, meta);
}

export interface RefreshInput {
  refreshToken: string;
}

/**
 * Rotate a refresh token. The user is re-read first so a deleted account cannot
 * keep refreshing with a token issued before it disappeared.
 */
export async function refresh(input: RefreshInput, meta: SessionMeta): Promise<TokenPair> {
  const { sub } = verifyRefreshTokenPayload(input.refreshToken);
  const user = Types.ObjectId.isValid(sub) ? await User.findById(sub) : null;
  if (!user) throw AppError.unauthorized('INVALID_REFRESH_TOKEN', 'Invalid refresh token');

  return rotateSession(input.refreshToken, { id: String(user._id), role: user.role }, meta);
}

export async function logout(input: RefreshInput): Promise<void> {
  await revokeSession(input.refreshToken);
}

export async function logoutAll(userId: string): Promise<void> {
  await revokeAllSessions(userId);
}

export interface ForgotPasswordInput {
  email: string;
}

/** Always answers the same way, so it cannot be used to discover accounts. */
export async function forgotPassword(input: ForgotPasswordInput): Promise<void> {
  const user = await User.findOne({ email: input.email.trim().toLowerCase() });
  if (!user) return;
  await issueCode(user, 'password_reset', { respectCooldown: true });
}

export interface ResetPasswordInput {
  email: string;
  code: string;
  password: string;
}

export async function resetPassword(input: ResetPasswordInput): Promise<void> {
  const user = await User.findOne({ email: input.email.trim().toLowerCase() }).select('+passwordHash');
  if (!user) throw invalidCode();

  await consumeCode(user, 'password_reset', input.code);

  user.passwordHash = await argon2.hash(input.password, ARGON2_OPTIONS);
  await user.save();

  // A reset means "whoever holds the old sessions is not me": drop them all.
  await revokeAllSessions(user._id);
}

export async function getCurrentUser(userId: string): Promise<PublicUser> {
  const user = Types.ObjectId.isValid(userId) ? await User.findById(userId) : null;
  if (!user) throw AppError.unauthorized('UNAUTHORIZED', 'Authentication required');
  return toPublicUser(user);
}
