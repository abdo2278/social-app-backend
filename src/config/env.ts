import path from 'node:path';
import dotenv from 'dotenv';
import { z } from 'zod';

/**
 * Configuration is read from environment variables only, so this module can be
 * dropped into any project unchanged. `.env` is loaded when present; variables
 * that are already defined always win (that is how the tests configure
 * themselves), so nothing here depends on a specific file layout.
 */
dotenv.config({ path: path.resolve(process.cwd(), '.env') });

const booleanString = z.enum(['true', 'false']).transform((value) => value === 'true');

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  MONGODB_URI: z.string().min(1, 'MONGODB_URI is required'),

  ACCESS_TOKEN_SECRET: z.string().min(32, 'ACCESS_TOKEN_SECRET must be at least 32 characters'),
  REFRESH_TOKEN_SECRET: z.string().min(32, 'REFRESH_TOKEN_SECRET must be at least 32 characters'),
  ACCESS_TOKEN_TTL_SECONDS: z.coerce.number().int().positive().default(900),
  REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().positive().default(30),

  OTP_TTL_MINUTES: z.coerce.number().int().positive().default(10),
  OTP_MAX_ATTEMPTS: z.coerce.number().int().positive().default(5),
  OTP_RESEND_COOLDOWN_SECONDS: z.coerce.number().int().nonnegative().default(60),
  PASSWORD_MIN_LENGTH: z.coerce.number().int().min(8).default(8),

  RATE_LIMIT_WINDOW_MINUTES: z.coerce.number().int().positive().default(15),
  RATE_LIMIT_MAX: z.coerce.number().int().positive().default(300),
  AUTH_RATE_LIMIT_MAX: z.coerce.number().int().positive().default(20),

  CORS_ORIGINS: z.string().optional(),

  SMTP_HOST: z.string().optional(),
  SMTP_PORT: z.coerce.number().int().positive().optional(),
  SMTP_SECURE: booleanString.optional(),
  SMTP_USER: z.string().optional(),
  SMTP_PASS: z.string().optional(),
  MAIL_FROM: z.string().default('No Reply <no-reply@example.com>'),

  BODY_LIMIT: z.string().default('16kb'),
  LOG_LEVEL: z.enum(['debug', 'info', 'warn', 'error']).optional(),
});

const parsed = envSchema.safeParse(process.env);

if (!parsed.success) {
  const problems = parsed.error.issues
    .map((issue) => `  - ${issue.path.join('.') || 'env'}: ${issue.message}`)
    .join('\n');
  // Fail fast: a server running with half a configuration is worse than one
  // that refuses to start.
  console.error(`Invalid environment configuration:\n${problems}\n\nCopy .env.example to .env and fill it in.`);
  process.exit(1);
}

const raw = parsed.data;

export const env = {
  nodeEnv: raw.NODE_ENV,
  isProduction: raw.NODE_ENV === 'production',
  isTest: raw.NODE_ENV === 'test',
  port: raw.PORT,
  mongodbUri: raw.MONGODB_URI,

  accessTokenSecret: raw.ACCESS_TOKEN_SECRET,
  refreshTokenSecret: raw.REFRESH_TOKEN_SECRET,
  accessTokenTtlSeconds: raw.ACCESS_TOKEN_TTL_SECONDS,
  refreshTokenTtlDays: raw.REFRESH_TOKEN_TTL_DAYS,

  otpTtlMinutes: raw.OTP_TTL_MINUTES,
  otpMaxAttempts: raw.OTP_MAX_ATTEMPTS,
  otpResendCooldownSeconds: raw.OTP_RESEND_COOLDOWN_SECONDS,
  passwordMinLength: raw.PASSWORD_MIN_LENGTH,

  rateLimitWindowMinutes: raw.RATE_LIMIT_WINDOW_MINUTES,
  rateLimitMax: raw.RATE_LIMIT_MAX,
  authRateLimitMax: raw.AUTH_RATE_LIMIT_MAX,

  corsOrigins: (raw.CORS_ORIGINS ?? '')
    .split(',')
    .map((origin) => origin.trim())
    .filter((origin) => origin.length > 0),

  smtp: raw.SMTP_HOST
    ? {
        host: raw.SMTP_HOST,
        port: raw.SMTP_PORT ?? 587,
        secure: raw.SMTP_SECURE ?? false,
        user: raw.SMTP_USER,
        pass: raw.SMTP_PASS,
      }
    : null,
  mailFrom: raw.MAIL_FROM,

  bodyLimit: raw.BODY_LIMIT,
  logLevel: raw.LOG_LEVEL,
} as const;

export type Env = typeof env;
