import { randomUUID } from 'node:crypto';
import jwt from 'jsonwebtoken';
import { Types } from 'mongoose';
import { env } from '../../config/env';
import { AppError } from '../../common/errors/AppError';
import { safeEqualHex, sha256 } from '../../common/utils/crypto';
import { RefreshToken } from './refresh-token.model';
import type { AccessTokenPayload, RefreshTokenPayload, SessionMeta, TokenPair } from './auth.types';
import type { UserRole } from './auth.model';

const invalidToken = (): AppError => AppError.unauthorized('INVALID_TOKEN', 'Invalid or expired token');

function asAppError(error: unknown): AppError {
  if (error instanceof jwt.TokenExpiredError) {
    return AppError.unauthorized('TOKEN_EXPIRED', 'Token has expired');
  }
  return invalidToken();
}

export function signAccessToken(user: { id: string; role: UserRole }): string {
  const payload: AccessTokenPayload = { sub: user.id, type: 'access', role: user.role, jti: randomUUID() };
  return jwt.sign(payload, env.accessTokenSecret, { expiresIn: env.accessTokenTtlSeconds });
}

export function verifyAccessToken(token: string): AccessTokenPayload {
  let decoded: string | jwt.JwtPayload;
  try {
    decoded = jwt.verify(token, env.accessTokenSecret);
  } catch (error) {
    throw asAppError(error);
  }
  const payload = decoded as Partial<AccessTokenPayload>;
  // A refresh token must never be accepted where an access token is expected.
  if (payload.type !== 'access' || typeof payload.sub !== 'string' || typeof payload.role !== 'string') {
    throw invalidToken();
  }
  return payload as AccessTokenPayload;
}

function signRefreshToken(userId: string, jti: string, family: string): string {
  const payload: RefreshTokenPayload = { sub: userId, type: 'refresh', jti, family };
  return jwt.sign(payload, env.refreshTokenSecret, {
    expiresIn: env.refreshTokenTtlDays * 24 * 60 * 60,
  });
}

export function verifyRefreshTokenPayload(token: string): RefreshTokenPayload {
  let decoded: string | jwt.JwtPayload;
  try {
    decoded = jwt.verify(token, env.refreshTokenSecret);
  } catch (error) {
    throw asAppError(error);
  }
  const payload = decoded as Partial<RefreshTokenPayload>;
  if (
    payload.type !== 'refresh' ||
    typeof payload.sub !== 'string' ||
    typeof payload.jti !== 'string' ||
    typeof payload.family !== 'string'
  ) {
    throw invalidToken();
  }
  return payload as RefreshTokenPayload;
}

/** Revoke every still-active token that descends from one login. */
export async function revokeFamily(family: string): Promise<void> {
  await RefreshToken.updateMany({ family, revokedAt: null }, { $set: { revokedAt: new Date() } });
}

/** Revoke every session of a user (password change, "log out everywhere"). */
export async function revokeAllSessions(userId: string | Types.ObjectId): Promise<void> {
  const id = typeof userId === 'string' ? new Types.ObjectId(userId) : userId;
  await RefreshToken.updateMany({ user: id, revokedAt: null }, { $set: { revokedAt: new Date() } });
}

async function issueRefreshToken(
  userId: string,
  role: UserRole,
  meta: SessionMeta,
  family: string,
): Promise<TokenPair> {
  const jti = randomUUID();
  const refreshToken = signRefreshToken(userId, jti, family);
  const expiresAt = new Date(Date.now() + env.refreshTokenTtlDays * 24 * 60 * 60 * 1000);

  await RefreshToken.create({
    user: new Types.ObjectId(userId),
    jti,
    family,
    tokenHash: sha256(refreshToken),
    expiresAt,
    revokedAt: null,
    replacedByJti: null,
    createdByIp: meta.ip ?? null,
    userAgent: meta.userAgent ?? null,
  });

  return {
    accessToken: signAccessToken({ id: userId, role }),
    refreshToken,
    accessTokenExpiresIn: env.accessTokenTtlSeconds,
    refreshTokenExpiresAt: expiresAt,
    refreshTokenId: jti,
  };
}

/** Start a brand new session (a fresh login). */
export async function createSession(
  user: { id: string; role: UserRole },
  meta: SessionMeta,
): Promise<TokenPair> {
  return issueRefreshToken(user.id, user.role, meta, randomUUID());
}

/**
 * Exchange a refresh token for a new pair.
 *
 * Every successful call revokes the presented token and issues a new one in the
 * same family. Presenting an already-rotated token means it leaked, so the whole
 * family is destroyed and the client has to sign in again.
 */
export async function rotateSession(
  presentedToken: string,
  user: { id: string; role: UserRole },
  meta: SessionMeta,
): Promise<TokenPair> {
  const payload = verifyRefreshTokenPayload(presentedToken);

  if (payload.sub !== user.id) {
    await revokeFamily(payload.family);
    throw AppError.unauthorized('INVALID_REFRESH_TOKEN', 'Invalid refresh token');
  }

  const stored = await RefreshToken.findOne({ jti: payload.jti });
  if (!stored) {
    throw AppError.unauthorized('INVALID_REFRESH_TOKEN', 'Invalid refresh token');
  }

  if (stored.revokedAt !== null) {
    // Replay of a rotated or logged-out token.
    await revokeFamily(stored.family);
    throw AppError.unauthorized('REFRESH_TOKEN_REUSED', 'Refresh token has already been used. Please sign in again.');
  }

  if (stored.expiresAt.getTime() <= Date.now()) {
    throw AppError.unauthorized('INVALID_REFRESH_TOKEN', 'Invalid refresh token');
  }

  if (!safeEqualHex(stored.tokenHash, sha256(presentedToken))) {
    await revokeFamily(stored.family);
    throw AppError.unauthorized('INVALID_REFRESH_TOKEN', 'Invalid refresh token');
  }

  // Conditional update: if two requests race with the same token, exactly one
  // wins the rotation and the loser is treated as a replay.
  const claimed = await RefreshToken.findOneAndUpdate(
    { jti: payload.jti, revokedAt: null },
    { $set: { revokedAt: new Date() } },
    { new: true },
  );

  if (!claimed) {
    await revokeFamily(stored.family);
    throw AppError.unauthorized('REFRESH_TOKEN_REUSED', 'Refresh token has already been used. Please sign in again.');
  }

  const pair = await issueRefreshToken(user.id, user.role, meta, stored.family);
  await RefreshToken.updateOne({ jti: payload.jti }, { $set: { replacedByJti: pair.refreshTokenId } });
  return pair;
}

/** Revoke the session a refresh token belongs to. Safe to call twice. */
export async function revokeSession(refreshToken: string): Promise<void> {
  const payload = verifyRefreshTokenPayload(refreshToken);
  await RefreshToken.updateOne({ jti: payload.jti, revokedAt: null }, { $set: { revokedAt: new Date() } });
}
