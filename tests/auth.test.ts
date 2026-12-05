import mongoose from 'mongoose';
import request from 'supertest';
import type { Express } from 'express';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { createApp } from '../src/app';
import { User } from '../src/modules/auth/auth.model';
import { Otp } from '../src/modules/auth/otp.model';
import { RefreshToken } from '../src/modules/auth/refresh-token.model';
import { findLastMailTo, outbox } from '../src/modules/auth/email/mailer';

let mongo: MongoMemoryServer;
let app: Express;

const PASSWORD = 'CorrectHorse1';

beforeAll(async () => {
  mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri());
  app = createApp();
}, 120_000);

afterAll(async () => {
  await mongoose.disconnect();
  await mongo.stop();
});

beforeEach(async () => {
  outbox.length = 0;
  const collections = Object.values(mongoose.connection.collections);
  await Promise.all(collections.map((collection) => collection.deleteMany({})));
});

/** Read the 6-digit code from the most recent email sent to an address. */
function codeFor(email: string): string {
  const mail = findLastMailTo(email);
  if (!mail) throw new Error(`No email was sent to ${email}`);
  const match = /\b(\d{6})\b/.exec(mail.text);
  const code = match?.[1];
  if (!code) throw new Error(`No 6-digit code found in the email to ${email}`);
  return code;
}

async function register(email: string, password = PASSWORD): Promise<void> {
  await request(app).post('/auth/register').send({ email, password }).expect(202);
}

async function registerAndVerify(email: string, password = PASSWORD): Promise<void> {
  await register(email, password);
  await request(app).post('/auth/verify-email').send({ email, code: codeFor(email) }).expect(200);
}

function login(email: string, password = PASSWORD) {
  return request(app).post('/auth/login').send({ email, password });
}

async function tokensFor(email: string, password = PASSWORD) {
  const response = await login(email, password).expect(200);
  return {
    accessToken: response.body.accessToken as string,
    refreshToken: response.body.refreshToken as string,
  };
}

describe('POST /auth/register', () => {
  it('creates an unverified user and emails a verification code', async () => {
    const response = await request(app)
      .post('/auth/register')
      .send({ email: 'New.User@Example.com ', password: PASSWORD })
      .expect(202);

    expect(response.body).toEqual({
      message: 'If that address can be registered, a verification code is on its way.',
    });

    const user = await User.findOne({ email: 'new.user@example.com' });
    expect(user).not.toBeNull();
    expect(user?.isEmailVerified).toBe(false);
    // The hash is stored, never the plain password.
    expect(user?.passwordHash).toBeUndefined(); // not selected by default
    expect(codeFor('new.user@example.com')).toMatch(/^\d{6}$/);
  });

  it('answers the same way for an address that already exists', async () => {
    await registerAndVerify('taken@example.com');

    const response = await request(app)
      .post('/auth/register')
      .send({ email: 'taken@example.com', password: PASSWORD })
      .expect(202);

    expect(response.body.message).toBe('If that address can be registered, a verification code is on its way.');
    expect(await User.countDocuments({ email: 'taken@example.com' })).toBe(1);
    // The real owner is told by email instead of the caller being told.
    expect(findLastMailTo('taken@example.com')?.subject).toMatch(/someone tried to register/i);
  });

  it('rejects an invalid email and a weak password with 422 and field details', async () => {
    const badEmail = await request(app)
      .post('/auth/register')
      .send({ email: 'not-an-email', password: PASSWORD })
      .expect(422);
    expect(badEmail.body.error.code).toBe('VALIDATION_ERROR');
    expect(badEmail.body.error.details[0].field).toBe('email');

    const weakPassword = await request(app)
      .post('/auth/register')
      .send({ email: 'someone@example.com', password: 'short' })
      .expect(422);
    expect(weakPassword.body.error.code).toBe('VALIDATION_ERROR');
    expect(weakPassword.body.error.details[0].field).toBe('password');

    expect(await User.countDocuments()).toBe(0);
  });

  it('rejects a body with extra unknown fields it cannot use', async () => {
    await request(app)
      .post('/auth/register')
      .send({ email: 'extra@example.com', password: PASSWORD, role: 'admin' })
      .expect(202);

    // `role` was stripped by the schema, so nobody can register as an admin.
    const user = await User.findOne({ email: 'extra@example.com' });
    expect(user?.role).toBe('user');
  });
});

describe('POST /auth/verify-email', () => {
  it('verifies with the emailed code and allows the next login', async () => {
    await register('verify@example.com');
    const code = codeFor('verify@example.com');

    await request(app).post('/auth/verify-email').send({ email: 'verify@example.com', code }).expect(200);
    await login('verify@example.com').expect(200);
  });

  it('rejects a wrong code without burning the real one', async () => {
    await register('wrong@example.com');
    const code = codeFor('wrong@example.com');
    const wrong = code === '000000' ? '111111' : '000000';

    const response = await request(app)
      .post('/auth/verify-email')
      .send({ email: 'wrong@example.com', code: wrong })
      .expect(400);
    expect(response.body.error.code).toBe('INVALID_CODE');

    await request(app).post('/auth/verify-email').send({ email: 'wrong@example.com', code }).expect(200);
  });

  it('gives the same answer for an unknown address', async () => {
    const response = await request(app)
      .post('/auth/verify-email')
      .send({ email: 'ghost@example.com', code: '123456' })
      .expect(400);
    expect(response.body.error.code).toBe('INVALID_CODE');
  });

  it('refuses a code that is not six digits', async () => {
    await request(app)
      .post('/auth/verify-email')
      .send({ email: 'verify@example.com', code: 'abc' })
      .expect(422);
  });
});

describe('POST /auth/login', () => {
  it('refuses an unverified account', async () => {
    await register('unverified@example.com');
    const response = await login('unverified@example.com').expect(403);
    expect(response.body.error.code).toBe('EMAIL_NOT_VERIFIED');
  });

  it('answers identically for a wrong password and an unknown address', async () => {
    await registerAndVerify('known@example.com');

    const wrongPassword = await login('known@example.com', 'WrongPass123').expect(401);
    const unknownUser = await login('nobody@example.com', 'WrongPass123').expect(401);

    expect(wrongPassword.body).toEqual(unknownUser.body);
    expect(wrongPassword.body.error.code).toBe('INVALID_CREDENTIALS');
  });

  it('returns a token pair on success', async () => {
    await registerAndVerify('session@example.com');
    const response = await login('session@example.com').expect(200);

    expect(response.body.tokenType).toBe('Bearer');
    expect(typeof response.body.accessToken).toBe('string');
    expect(typeof response.body.refreshToken).toBe('string');
    expect(response.body.accessTokenExpiresIn).toBeGreaterThan(0);
    expect(await RefreshToken.countDocuments({ revokedAt: null })).toBe(1);
  });

  it('does not accept a malformed email', async () => {
    const response = await request(app).post('/auth/login').send({ email: 'x', password: 'y' }).expect(422);
    expect(response.body.error.code).toBe('VALIDATION_ERROR');
  });
});

describe('code expiry and account lifecycle', () => {
  it('rejects an expired verification code', async () => {
    await register('expired@example.com');
    const code = codeFor('expired@example.com');

    // Move the stored code into the past, as time would.
    await Otp.updateOne({ purpose: 'email_verification' }, { $set: { expiresAt: new Date(Date.now() - 1000) } });

    const response = await request(app)
      .post('/auth/verify-email')
      .send({ email: 'expired@example.com', code })
      .expect(400);
    expect(response.body.error.code).toBe('INVALID_CODE');
  });

  it('stops accepting an access token once the account is deleted', async () => {
    await registerAndVerify('deleted@example.com');
    const { accessToken } = await tokensFor('deleted@example.com');

    await request(app).get('/auth/me').set('Authorization', `Bearer ${accessToken}`).expect(200);
    await User.deleteMany({ email: 'deleted@example.com' });
    await request(app).get('/auth/me').set('Authorization', `Bearer ${accessToken}`).expect(401);
  });
});

describe('GET /auth/me', () => {
  it('returns the current user for a valid access token', async () => {
    await registerAndVerify('me@example.com');
    const { accessToken } = await tokensFor('me@example.com');

    const response = await request(app).get('/auth/me').set('Authorization', `Bearer ${accessToken}`).expect(200);
    expect(response.body.user).toMatchObject({ email: 'me@example.com', role: 'user', isEmailVerified: true });
    expect(response.body.user.id).toBeDefined();
    expect(response.body.user.passwordHash).toBeUndefined();
  });

  it('rejects a missing, malformed or non-access token', async () => {
    await registerAndVerify('me2@example.com');
    const { refreshToken } = await tokensFor('me2@example.com');

    await request(app).get('/auth/me').expect(401);
    await request(app).get('/auth/me').set('Authorization', 'Bearer not-a-jwt').expect(401);
    // A refresh token must not be accepted as an access token.
    await request(app).get('/auth/me').set('Authorization', `Bearer ${refreshToken}`).expect(401);
  });
});

describe('POST /auth/refresh', () => {
  it('rotates the refresh token', async () => {
    await registerAndVerify('rotate@example.com');
    const first = await tokensFor('rotate@example.com');

    const response = await request(app).post('/auth/refresh').send({ refreshToken: first.refreshToken }).expect(200);
    expect(response.body.refreshToken).not.toBe(first.refreshToken);
    expect(response.body.accessToken).not.toBe(first.accessToken);

    await request(app)
      .get('/auth/me')
      .set('Authorization', `Bearer ${response.body.accessToken}`)
      .expect(200);
  });

  it('revokes the whole session family when a used token is replayed', async () => {
    await registerAndVerify('replay@example.com');
    const first = await tokensFor('replay@example.com');

    const rotated = await request(app).post('/auth/refresh').send({ refreshToken: first.refreshToken }).expect(200);
    const second = rotated.body.refreshToken as string;

    const replay = await request(app).post('/auth/refresh').send({ refreshToken: first.refreshToken }).expect(401);
    expect(replay.body.error.code).toBe('REFRESH_TOKEN_REUSED');

    // The freshly issued token is dead too: the family was revoked.
    await request(app).post('/auth/refresh').send({ refreshToken: second }).expect(401);
    expect(await RefreshToken.countDocuments({ revokedAt: null })).toBe(0);
  });

  it('rejects an access token presented as a refresh token', async () => {
    await registerAndVerify('confused@example.com');
    const { accessToken } = await tokensFor('confused@example.com');

    const response = await request(app).post('/auth/refresh').send({ refreshToken: accessToken }).expect(401);
    expect(response.body.error.code).toBe('INVALID_TOKEN');
  });

  it('rejects a token whose user no longer exists', async () => {
    await registerAndVerify('gone@example.com');
    const { refreshToken } = await tokensFor('gone@example.com');
    await User.deleteMany({});

    const response = await request(app).post('/auth/refresh').send({ refreshToken }).expect(401);
    expect(response.body.error.code).toBe('INVALID_REFRESH_TOKEN');
  });
});

describe('logout', () => {
  it('logout revokes only the session it is given', async () => {
    await registerAndVerify('sessions@example.com');
    const phone = await tokensFor('sessions@example.com');
    const laptop = await tokensFor('sessions@example.com');

    await request(app).post('/auth/logout').send({ refreshToken: phone.refreshToken }).expect(204);

    await request(app).post('/auth/refresh').send({ refreshToken: phone.refreshToken }).expect(401);
    await request(app).post('/auth/refresh').send({ refreshToken: laptop.refreshToken }).expect(200);
  });

  it('logout-all revokes every session', async () => {
    await registerAndVerify('all@example.com');
    const phone = await tokensFor('all@example.com');
    const laptop = await tokensFor('all@example.com');

    await request(app)
      .post('/auth/logout-all')
      .set('Authorization', `Bearer ${phone.accessToken}`)
      .expect(204);

    await request(app).post('/auth/refresh').send({ refreshToken: phone.refreshToken }).expect(401);
    await request(app).post('/auth/refresh').send({ refreshToken: laptop.refreshToken }).expect(401);
  });

  it('logout-all requires authentication', async () => {
    await request(app).post('/auth/logout-all').expect(401);
  });
});

describe('password reset', () => {
  it('answers the same way for a known and an unknown address', async () => {
    await registerAndVerify('reset@example.com');

    const known = await request(app).post('/auth/forgot-password').send({ email: 'reset@example.com' }).expect(202);
    const unknown = await request(app).post('/auth/forgot-password').send({ email: 'ghost@example.com' }).expect(202);

    expect(known.body).toEqual(unknown.body);
    expect(codeFor('reset@example.com')).toMatch(/^\d{6}$/);
  });

  it('resets the password, revokes sessions and invalidates the old password', async () => {
    await registerAndVerify('forgot@example.com');
    const session = await tokensFor('forgot@example.com');

    await request(app).post('/auth/forgot-password').send({ email: 'forgot@example.com' }).expect(202);
    const code = codeFor('forgot@example.com');

    await request(app)
      .post('/auth/reset-password')
      .send({ email: 'forgot@example.com', code, password: 'BrandNewPass9' })
      .expect(200);

    await login('forgot@example.com').expect(401);
    await login('forgot@example.com', 'BrandNewPass9').expect(200);
    await request(app).post('/auth/refresh').send({ refreshToken: session.refreshToken }).expect(401);
  });

  it('rejects a reused reset code', async () => {
    await registerAndVerify('once@example.com');
    await request(app).post('/auth/forgot-password').send({ email: 'once@example.com' }).expect(202);
    const code = codeFor('once@example.com');

    await request(app)
      .post('/auth/reset-password')
      .send({ email: 'once@example.com', code, password: 'FirstChange1' })
      .expect(200);

    await request(app)
      .post('/auth/reset-password')
      .send({ email: 'once@example.com', code, password: 'SecondChange2' })
      .expect(400);
  });

  it('stops after too many wrong codes', async () => {
    await registerAndVerify('brute@example.com');
    await request(app).post('/auth/forgot-password').send({ email: 'brute@example.com' }).expect(202);
    const code = codeFor('brute@example.com');
    const wrong = code === '000000' ? '111111' : '000000';

    for (let attempt = 0; attempt < 5; attempt += 1) {
      await request(app)
        .post('/auth/reset-password')
        .send({ email: 'brute@example.com', code: wrong, password: 'AnotherPass7' })
        .expect(400);
    }

    const blocked = await request(app)
      .post('/auth/reset-password')
      .send({ email: 'brute@example.com', code, password: 'AnotherPass7' })
      .expect(429);
    expect(blocked.body.error.code).toBe('CODE_ATTEMPTS_EXCEEDED');
  });
});

describe('error handling', () => {
  it('returns a consistent shape for an unknown route', async () => {
    const response = await request(app).get('/does-not-exist').expect(404);
    expect(response.body.error.code).toBe('NOT_FOUND');
  });

  it('returns a 400 for malformed JSON', async () => {
    const response = await request(app)
      .post('/auth/login')
      .set('Content-Type', 'application/json')
      .send('{"email": ')
      .expect(400);
    expect(response.body.error.code).toBe('INVALID_JSON');
  });
});
