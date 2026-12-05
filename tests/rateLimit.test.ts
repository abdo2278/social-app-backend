import express from 'express';
import request from 'supertest';
import { createRateLimiter } from '../src/common/middleware/rateLimit';

describe('createRateLimiter', () => {
  it('answers 429 in the shared error shape once the budget is spent', async () => {
    const app = express();
    app.get('/ping', createRateLimiter({ windowMinutes: 1, max: 2 }), (_req, res) => {
      res.status(200).json({ ok: true });
    });

    await request(app).get('/ping').expect(200);
    await request(app).get('/ping').expect(200);
    const blocked = await request(app).get('/ping').expect(429);

    expect(blocked.body.error.code).toBe('TOO_MANY_REQUESTS');
  });
});
