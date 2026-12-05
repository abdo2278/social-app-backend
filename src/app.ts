import express, { type Express } from 'express';
import cors from 'cors';
import helmet from 'helmet';
import { env } from './config/env';
import { authRouter } from './modules/auth/auth.routes';
import { errorHandler, notFoundHandler } from './common/middleware/errorHandler';
import { createRateLimiter } from './common/middleware/rateLimit';

/**
 * Builds the Express app without starting a server, so tests can drive it with
 * supertest and the process entry point stays tiny.
 */
export function createApp(): Express {
  const app = express();

  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  app.use(helmet());
  app.use(
    cors({
      origin: env.corsOrigins.length > 0 ? env.corsOrigins : false,
      credentials: true,
    }),
  );
  app.use(express.json({ limit: env.bodyLimit }));

  app.use(
    createRateLimiter({
      windowMinutes: env.rateLimitWindowMinutes,
      max: env.rateLimitMax,
    }),
  );

  app.get('/health', (_req, res) => {
    res.status(200).json({ status: 'ok' });
  });

  // Feature routers. Adding a feature means adding one line here.
  app.use('/auth', authRouter);

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
