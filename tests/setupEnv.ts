/**
 * Jest `setupFiles` entry: runs before any test file imports application code,
 * so `src/config/env.ts` sees a complete, explicit configuration.
 */
process.env.NODE_ENV = 'test';
process.env.LOG_LEVEL = 'error';
process.env.MONGODB_URI = 'mongodb://127.0.0.1:27017/placeholder-not-used';

process.env.ACCESS_TOKEN_SECRET = 'test-access-secret-0123456789-abcdefghij';
process.env.REFRESH_TOKEN_SECRET = 'test-refresh-secret-0123456789-abcdefghij';

// Keep the suite fast and free of cooldown waits.
process.env.OTP_RESEND_COOLDOWN_SECONDS = '0';
process.env.PASSWORD_MIN_LENGTH = '8';

// The suite must never trip its own rate limiters.
process.env.RATE_LIMIT_MAX = '1000';
process.env.AUTH_RATE_LIMIT_MAX = '1000';

// Make sure a developer's local .env cannot leak real SMTP settings into tests.
delete process.env.SMTP_HOST;
delete process.env.SMTP_USER;
delete process.env.SMTP_PASS;
