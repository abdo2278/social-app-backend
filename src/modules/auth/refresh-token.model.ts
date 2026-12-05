import { Schema, model, type Model, type Types } from 'mongoose';

/**
 * One document per issued refresh token.
 *
 * Rotation works like this: every refresh creates a new document in the same
 * `family`. The old document is marked revoked and points at its replacement.
 * If a revoked token is presented again, someone is replaying a stolen token,
 * so the whole family is revoked.
 */
export interface RefreshTokenDoc {
  user: Types.ObjectId;
  /** JWT id (jti) of this refresh token. */
  jti: string;
  /** Session family: all tokens descended from one login. */
  family: string;
  /** SHA-256 of the signed token, so a database leak does not leak usable tokens. */
  tokenHash: string;
  expiresAt: Date;
  revokedAt: Date | null;
  replacedByJti: string | null;
  createdByIp: string | null;
  userAgent: string | null;
  createdAt: Date;
  updatedAt: Date;
}

const refreshTokenSchema = new Schema<RefreshTokenDoc>(
  {
    user: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    jti: { type: String, required: true, unique: true },
    family: { type: String, required: true, index: true },
    tokenHash: { type: String, required: true },
    // TTL index: Mongo deletes the document once the token cannot be used anyway.
    expiresAt: { type: Date, required: true, index: { expires: 0 } },
    revokedAt: { type: Date, default: null },
    replacedByJti: { type: String, default: null },
    createdByIp: { type: String, default: null },
    userAgent: { type: String, default: null },
  },
  { timestamps: true, versionKey: false },
);

export const RefreshToken: Model<RefreshTokenDoc> = model<RefreshTokenDoc>('RefreshToken', refreshTokenSchema);
