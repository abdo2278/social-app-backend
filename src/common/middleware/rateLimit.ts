import rateLimit from 'express-rate-limit';

interface RateLimitOptions {
  windowMinutes: number;
  max: number;
  message?: string;
}

/**
 * In-memory rate limiter. For a multi-instance deployment point express-rate-limit
 * at a shared store (Redis) instead; the route wiring stays the same.
 */
export function createRateLimiter(options: RateLimitOptions) {
  return rateLimit({
    windowMs: options.windowMinutes * 60 * 1000,
    limit: options.max,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    handler: (_req, res) => {
      res.status(429).json({
        error: {
          code: 'TOO_MANY_REQUESTS',
          message: options.message ?? 'Too many requests. Please try again later.',
        },
      });
    },
  });
}
