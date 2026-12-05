import type { UserRole } from './auth.model';

/** The authenticated user attached to a request by `requireAuth`. */
export interface AuthUser {
  id: string;
  email: string;
  role: UserRole;
  isEmailVerified: boolean;
}

declare global {
  namespace Express {
    interface Request {
      user?: AuthUser;
    }
  }
}

export interface AccessTokenPayload {
  sub: string;
  type: 'access';
  role: UserRole;
  /** Unique id of this token. Makes each issued token distinct and gives a future revocation list a key. */
  jti: string;
}

export interface RefreshTokenPayload {
  sub: string;
  type: 'refresh';
  jti: string;
  family: string;
}

export interface SessionMeta {
  ip?: string | undefined;
  userAgent?: string | undefined;
}

export interface TokenPair {
  accessToken: string;
  refreshToken: string;
  /** Access token lifetime in seconds, for clients that cache it. */
  accessTokenExpiresIn: number;
  refreshTokenExpiresAt: Date;
  /** jti of the refresh token that was just issued (used for rotation bookkeeping). */
  refreshTokenId: string;
}
