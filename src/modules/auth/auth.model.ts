import { Schema, model, type HydratedDocument, type Model } from 'mongoose';

export type UserRole = 'user' | 'admin';

export interface UserAttrs {
  email: string;
  passwordHash: string;
  role?: UserRole;
  isEmailVerified?: boolean;
}

export interface UserDoc extends UserAttrs {
  role: UserRole;
  isEmailVerified: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export type UserDocument = HydratedDocument<UserDoc>;

const userSchema = new Schema<UserDoc>(
  {
    email: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
      maxlength: 254,
    },
    // Never selected by default: a query has to ask for it explicitly.
    passwordHash: { type: String, required: true, select: false },
    role: { type: String, enum: ['user', 'admin'], default: 'user', required: true },
    isEmailVerified: { type: Boolean, default: false, required: true },
  },
  {
    timestamps: true,
    versionKey: false,
    toJSON: {
      transform: (_doc, ret: Record<string, unknown>) => {
        ret.id = String(ret._id);
        delete ret._id;
        delete ret.passwordHash;
        return ret;
      },
    },
  },
);

export const User: Model<UserDoc> = model<UserDoc>('User', userSchema);

/** Shape sent to clients. Never includes the password hash. */
export interface PublicUser {
  id: string;
  email: string;
  role: UserRole;
  isEmailVerified: boolean;
  createdAt: Date;
}

export function toPublicUser(user: UserDocument): PublicUser {
  return {
    id: String(user._id),
    email: user.email,
    role: user.role,
    isEmailVerified: user.isEmailVerified,
    createdAt: user.createdAt,
  };
}
