import { Schema, model, type Model, type Types } from 'mongoose';

export type OtpPurpose = 'email_verification' | 'password_reset';

/**
 * One active one-time code per user and purpose. The code itself is stored as a
 * SHA-256 hash; the plain code only ever exists in the email that carries it.
 */
export interface OtpDoc {
  user: Types.ObjectId;
  email: string;
  purpose: OtpPurpose;
  codeHash: string;
  expiresAt: Date;
  attempts: number;
  lastSentAt: Date;
  consumedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

const otpSchema = new Schema<OtpDoc>(
  {
    user: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    email: { type: String, required: true },
    purpose: { type: String, enum: ['email_verification', 'password_reset'], required: true },
    codeHash: { type: String, required: true },
    expiresAt: { type: Date, required: true, index: { expires: 0 } },
    attempts: { type: Number, default: 0, required: true },
    lastSentAt: { type: Date, required: true },
    consumedAt: { type: Date, default: null },
  },
  { timestamps: true, versionKey: false },
);

// At most one live code per user and purpose; issuing a new one overwrites it.
otpSchema.index({ user: 1, purpose: 1 }, { unique: true });

export const Otp: Model<OtpDoc> = model<OtpDoc>('Otp', otpSchema);
