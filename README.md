# social-app-backend

Backend for a social app, built feature by feature. The first milestone is a self-contained TypeScript authentication module: email/password accounts with email verification, JWT access tokens, rotating refresh tokens with reuse detection, logout, and password reset by emailed one-time code.

The auth module depends on nothing outside `src/modules/auth` except a handful of small shared helpers, so the same folder can be lifted into another Express project unchanged. See [Reusing the auth module](#reusing-the-auth-module).

## Features

- Registration with email/password, argon2id password hashing, and a 6-digit email verification code.
- Login that issues a short-lived access JWT plus a rotating refresh JWT.
- Refresh token rotation with family-wide revocation when a used token is replayed.
- Per-session logout and logout from every device.
- Password reset by emailed one-time code; a reset revokes every existing session.
- One-time codes that are hashed at rest, single use, attempt-limited, and rate-limited per address.
- Uniform responses on `register`, `forgot-password` and `login`, so accounts cannot be enumerated.
- Central error handling with a single JSON error shape and no internal detail leakage.
- Rate limiting on the whole API, with a tighter budget on credential endpoints.
- Startup configuration validation: the process refuses to start with a broken environment.

## Tech stack

| Concern | Choice |
| --- | --- |
| Language | TypeScript 5, `strict` plus `noUncheckedIndexedAccess`, `noUnusedLocals`, `noUnusedParameters` |
| Runtime | Node.js 20 or newer |
| HTTP | Express 4 |
| Database | MongoDB via Mongoose 8 |
| Validation | zod 3, at every route boundary |
| Passwords | argon2id (`argon2`) |
| Tokens | `jsonwebtoken`: stateless access JWT, database-backed refresh JWT |
| Email | nodemailer, with a console fallback when SMTP is not configured |
| Security headers / CORS | helmet, cors |
| Rate limiting | express-rate-limit |
| Tests | Jest, ts-jest, supertest, mongodb-memory-server |

## Architecture

The code follows one rule: routes know URLs, controllers know HTTP, services know rules, models know storage.

```
HTTP request
  -> helmet, cors, json body parser, global rate limiter     (src/app.ts)
  -> route table                                             (src/modules/auth/auth.routes.ts)
  -> per-route rate limiter, zod validation                  (auth.routes.ts, validate.ts)
  -> controller: HTTP in, HTTP out                           (auth.controller.ts)
  -> service: the rules                                      (auth.service.ts, auth.tokens.ts)
  -> Mongoose models                                         (auth.model.ts, otp.model.ts, refresh-token.model.ts)
  -> central error handler: one response shape               (errorHandler.ts)
```

- `createApp()` builds the Express app without listening, so tests drive it with supertest and `server.ts` stays a thin entry point that connects to MongoDB, listens, and shuts down on `SIGINT`/`SIGTERM`.
- Every async handler is wrapped, so a rejected promise reaches the central error handler instead of hanging the request.
- `AppError` is the only error type whose message is shown to a client. Anything else is logged with a stack and answered with a generic `500`.
- Three collections back the module:

| Model | Collection | Purpose |
| --- | --- | --- |
| `User` | `users` | Email (unique, lowercased), password hash (`select: false`), role (`user`/`admin`), `isEmailVerified` |
| `Otp` | `otps` | One live code per user and purpose, stored as a SHA-256 hash, with expiry, attempts and resend timestamp |
| `RefreshToken` | `refreshtokens` | One document per issued refresh token: `jti`, `family`, SHA-256 of the token, expiry, revocation state, replacement link, IP and user agent |

TTL indexes delete expired codes and expired refresh token documents automatically.

## Project structure

```
src/
  app.ts                          Express app factory (middleware, routes, error handling)
  server.ts                       Process entry point: connect, listen, graceful shutdown
  config/
    env.ts                        All settings from environment variables, validated with zod at boot
    database.ts                   connect / disconnect helpers
  common/
    errors/AppError.ts            Client-safe error type with status, code and optional details
    middleware/errorHandler.ts    Central error handler and 404 handler
    middleware/validate.ts        zod validation middleware (replaces req.body with parsed data)
    middleware/rateLimit.ts       Rate limiter factory
    utils/asyncHandler.ts         Wraps async route handlers so rejections reach the error handler
    utils/crypto.ts               SHA-256, uniform numeric code generation, constant-time compare
    utils/logger.ts               Minimal leveled logger
  modules/
    auth/
      auth.routes.ts              Route table: paths, limiters, validation, handlers
      auth.controller.ts          HTTP in / HTTP out, no business logic
      auth.service.ts             Register, verify, login, refresh, logout, reset, current user
      auth.tokens.ts              Sign, verify, rotate and revoke tokens
      auth.model.ts               User schema and the public user shape
      otp.model.ts                One-time code schema
      refresh-token.model.ts      Refresh token schema and rotation bookkeeping
      auth.validation.ts          zod schemas for every request body
      auth.middleware.ts          requireAuth: Bearer access token, user re-read from the database
      auth.types.ts               Token payload types and the `req.user` declaration
      email/
        mailer.ts                 nodemailer transport, console fallback, in-memory outbox
        templates.ts              Email copy (verification, reset, account-exists notice)
tests/
  auth.test.ts                    End-to-end HTTP tests against an in-memory MongoDB
  rateLimit.test.ts               Rate limiter behaviour
  setupEnv.ts                     Test environment variables, loaded before app code
```

## Prerequisites

- Node.js 20 or newer (`engines` in `package.json`).
- MongoDB running locally or reachable through a connection string (Atlas works).
- An SMTP account if you want real email delivery. Without one, codes are printed to the console in development.

## Installation

```bash
git clone https://github.com/abdo2278/social-app-backend.git
cd social-app-backend
npm install

cp .env.example .env
# then edit .env: set MONGODB_URI and both token secrets
```

Generate the two secrets (run it twice; the values must differ):

```bash
node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"
```

The app validates the environment at startup and exits with a list of problems if anything required is missing or too short.

## Environment variables

| Variable | Required | Default | Description |
| --- | --- | --- | --- |
| `NODE_ENV` | no | `development` | `development`, `test` or `production` |
| `PORT` | no | `3000` | HTTP port |
| `MONGODB_URI` | yes | - | MongoDB connection string |
| `ACCESS_TOKEN_SECRET` | yes | - | 32+ characters; signs access tokens |
| `REFRESH_TOKEN_SECRET` | yes | - | 32+ characters and different from the access secret; signs refresh tokens |
| `ACCESS_TOKEN_TTL_SECONDS` | no | `900` | Access token lifetime in seconds |
| `REFRESH_TOKEN_TTL_DAYS` | no | `30` | Refresh token lifetime in days |
| `OTP_TTL_MINUTES` | no | `10` | How long a one-time code stays valid |
| `OTP_MAX_ATTEMPTS` | no | `5` | Wrong guesses before a code is locked |
| `OTP_RESEND_COOLDOWN_SECONDS` | no | `60` | Minimum gap between codes sent to one address |
| `PASSWORD_MIN_LENGTH` | no | `8` | Minimum password length; cannot be set below 8 |
| `RATE_LIMIT_WINDOW_MINUTES` | no | `15` | Rate limit window, in minutes |
| `RATE_LIMIT_MAX` | no | `300` | Requests per window per IP, whole API |
| `AUTH_RATE_LIMIT_MAX` | no | `20` | Requests per window per IP on credential routes |
| `CORS_ORIGINS` | no | - | Comma-separated allowed browser origins; empty disables cross-origin requests |
| `SMTP_HOST` | no | - | SMTP host; leave empty to print emails to the console |
| `SMTP_PORT` | no | `587` | SMTP port |
| `SMTP_SECURE` | no | `false` | `true` for implicit TLS |
| `SMTP_USER` | no | - | SMTP username |
| `SMTP_PASS` | no | - | SMTP password |
| `MAIL_FROM` | no | `No Reply <no-reply@example.com>` | From header on outgoing mail |
| `BODY_LIMIT` | no | `16kb` | Maximum JSON request body size |
| `LOG_LEVEL` | no | `info` (`error` in tests) | `debug`, `info`, `warn` or `error` |

`.env` is git-ignored; `.env.example` documents every variable with no real values.

## Running the app

Development, with reload on change:

```bash
npm run dev
```

Compiled build:

```bash
npm run build
npm start
```

Health check:

```bash
curl http://localhost:3000/health
```

```json
{ "status": "ok" }
```

### Email in development

With `SMTP_HOST` empty, nothing is sent: the message is printed to the terminal and kept in an in-memory outbox, which is how you read the 6-digit code while developing. Set the `SMTP_*` variables to deliver for real. In production, a missing SMTP configuration logs a warning, because the codes will not reach anyone.

## API reference

Base path is `/auth`; all requests and responses are JSON. "Bearer" means an `Authorization: Bearer <accessToken>` header.

| Method | Path | Auth | Body | Success | Notes |
| --- | --- | --- | --- | --- | --- |
| GET | `/health` | - | - | 200 | Liveness check |
| POST | `/auth/register` | - | `email`, `password` | 202 | Always the same answer, whether the address is new, unverified or already registered |
| POST | `/auth/verify-email` | - | `email`, `code` | 200 | Consumes the code and marks the account verified |
| POST | `/auth/login` | - | `email`, `password` | 200 | Returns a token pair; `403` until the email is verified |
| POST | `/auth/refresh` | - | `refreshToken` | 200 | Returns a new pair; the presented token stops working |
| POST | `/auth/logout` | - | `refreshToken` | 204 | Revokes that one session; safe to repeat |
| POST | `/auth/logout-all` | Bearer | - | 204 | Revokes every session of the user |
| POST | `/auth/forgot-password` | - | `email` | 202 | Always the same answer, whether the address exists |
| POST | `/auth/reset-password` | - | `email`, `code`, `password` | 200 | Sets the new password and revokes every session |
| GET | `/auth/me` | Bearer | - | 200 | Current user |

Rate limits: credential endpoints (`register`, `verify-email`, `login`, `forgot-password`, `reset-password`) share the tighter `AUTH_RATE_LIMIT_MAX` budget; `refresh` and `logout` use the general `RATE_LIMIT_MAX` budget. Both are per IP per window, and the general limiter also runs for the whole API.

### Error shape

Every error, from any layer, has the same body:

```json
{
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "Request validation failed",
    "details": [{ "field": "email", "message": "Enter a valid email address" }]
  }
}
```

| Status | Codes | When |
| --- | --- | --- |
| 400 | `INVALID_CODE`, `INVALID_JSON` | Bad or expired one-time code; body is not valid JSON |
| 401 | `UNAUTHORIZED`, `INVALID_TOKEN`, `TOKEN_EXPIRED`, `INVALID_CREDENTIALS`, `INVALID_REFRESH_TOKEN`, `REFRESH_TOKEN_REUSED` | Missing or bad token; wrong credentials; unusable refresh token |
| 403 | `EMAIL_NOT_VERIFIED` | Correct password, email not verified yet |
| 404 | `NOT_FOUND` | Unknown route |
| 409 | `DUPLICATE_KEY` | Unique constraint hit (deliberately generic) |
| 422 | `VALIDATION_ERROR` | Request body failed validation; `details` lists the fields |
| 429 | `TOO_MANY_REQUESTS`, `CODE_ATTEMPTS_EXCEEDED` | Rate limit, or too many wrong code attempts |
| 500 | `INTERNAL_ERROR` | Anything unexpected; logged with a stack on the server only |

### Request and response examples

Register:

```http
POST /auth/register HTTP/1.1
Host: localhost:3000
Content-Type: application/json

{ "email": "you@example.com", "password": "CorrectHorse1" }
```

```http
HTTP/1.1 202 Accepted
Content-Type: application/json

{ "message": "If that address can be registered, a verification code is on its way." }
```

Read the 6-digit code from the console (or the email) and verify:

```http
POST /auth/verify-email HTTP/1.1
Host: localhost:3000
Content-Type: application/json

{ "email": "you@example.com", "code": "123456" }
```

```http
HTTP/1.1 200 OK

{ "message": "Email verified. You can now sign in." }
```

Log in:

```http
POST /auth/login HTTP/1.1
Host: localhost:3000
Content-Type: application/json

{ "email": "you@example.com", "password": "CorrectHorse1" }
```

```json
{
  "tokenType": "Bearer",
  "accessToken": "eyJhbGciOiJIUzI1NiIs...",
  "accessTokenExpiresIn": 900,
  "refreshToken": "eyJhbGciOiJIUzI1NiIs...",
  "refreshTokenExpiresAt": "2027-01-04T12:00:00.000Z"
}
```

Call a protected route:

```http
GET /auth/me HTTP/1.1
Host: localhost:3000
Authorization: Bearer eyJhbGciOiJIUzI1NiIs...
```

```json
{
  "user": {
    "id": "6750f1b2c3d4e5f6a7b8c9d0",
    "email": "you@example.com",
    "role": "user",
    "isEmailVerified": true,
    "createdAt": "2026-12-05T12:00:00.000Z"
  }
}
```

Replaying a refresh token that was already rotated:

```http
POST /auth/refresh HTTP/1.1
Host: localhost:3000
Content-Type: application/json

{ "refreshToken": "eyJhbGciOiJIUzI1NiIs..." }
```

```json
{
  "error": {
    "code": "REFRESH_TOKEN_REUSED",
    "message": "Refresh token has already been used. Please sign in again."
  }
}
```

## Auth flows

### Register and email verification

1. `POST /auth/register` validates the body: email is trimmed and lowercased, the password must meet `PASSWORD_MIN_LENGTH` (8 or more), at most 128 characters, and contain at least one letter and one digit. Unknown body fields are stripped by zod, so a `role` field in the request has no effect.
2. For a new address the password is hashed with argon2id and the user is stored with `isEmailVerified: false`. A 6-digit code is generated with `crypto.randomInt`, stored as a SHA-256 hash with an expiry timestamp, and emailed.
3. For an address that already exists and is verified, no account is created: the owner gets an "someone tried to register with your email" notice and the caller sees the same `202` response.
4. For an address that exists but is unverified, a new code is issued (respecting `OTP_RESEND_COOLDOWN_SECONDS`), which is also how a user recovers a lost verification email. There is no separate resend endpoint.
5. `POST /auth/verify-email` loads the stored code for that user and purpose, checks expiry, attempt count and hash, marks it consumed, and sets `isEmailVerified: true`. Verifying twice is harmless and returns `200`, so retries after a lost response are safe.
6. Login refuses an unverified account with `403 EMAIL_NOT_VERIFIED`.

### Login

1. The user is looked up by lowercased email with `+passwordHash` selected explicitly.
2. If no user matches, a pre-computed decoy hash is verified anyway, so a failed login costs the same time whether or not the address exists.
3. A wrong password and an unknown address both answer `401 INVALID_CREDENTIALS` with the same message.
4. On success the service creates a new session: a fresh `family` id, a refresh token document holding the SHA-256 of the token, and a token pair.
5. The access token carries `sub`, `role`, `type: "access"` and a unique `jti`, and is signed with `ACCESS_TOKEN_SECRET`. It is never stored server-side.
6. `requireAuth` verifies the token, checks `type === "access"`, then re-reads the user from MongoDB and attaches `{ id, email, role, isEmailVerified }` to `req.user`. A deleted account therefore stops working immediately, not when its access token expires.

### Refresh token rotation and reuse detection

1. `POST /auth/refresh` verifies the refresh JWT signature, expiry and `type`, then re-reads the user so a deleted account cannot keep refreshing.
2. The stored document is loaded by `jti`. Unknown `jti` answers `401 INVALID_REFRESH_TOKEN`.
3. If the document is already revoked, someone replayed a used token: the whole `family` (every token descended from that login) is revoked and the answer is `401 REFRESH_TOKEN_REUSED`.
4. If the stored SHA-256 does not match the presented token, the family is revoked too.
5. The old token is claimed with a conditional update (`revokedAt: null`), so two concurrent refreshes with the same token cannot both succeed; the loser is treated as a replay.
6. A new pair is issued in the same family and the old document records `replacedByJti`.

The practical consequence for clients: store the new refresh token from every refresh response, and never refresh twice in parallel with the same token. Doing either will trip reuse detection and end the session.

### Password reset

1. `POST /auth/forgot-password` always answers `202` with the same message. If the address exists, a `password_reset` code is issued (respecting the resend cooldown) and emailed; if it does not, nothing happens.
2. `POST /auth/reset-password` takes `email`, `code` and the new password. The code must be the live one for that user and purpose, unexpired, unused, and under `OTP_MAX_ATTEMPTS` wrong guesses.
3. On success the password hash is replaced with a new argon2id hash and every session of the user is revoked, because a reset means the old sessions are no longer trusted.
4. A reset code is single use: consuming it marks it consumed, and a second attempt with the same code answers `400 INVALID_CODE`.

### One-time codes in general

- 6 digits, generated with a uniform cryptographically random source, stored only as a SHA-256 hash.
- Single use, and removed by a MongoDB TTL index when they expire.
- One live code per user and purpose, enforced by a unique index; issuing a new one overwrites it and resets the attempt counter.
- Wrong guesses increment `attempts`; at `OTP_MAX_ATTEMPTS` the endpoint answers `429 CODE_ATTEMPTS_EXCEEDED` and a new code must be requested.
- Every failure mode (unknown address, expired, wrong, already used) answers with the same `400 INVALID_CODE` message, except the attempt limit.

## Security notes

- **Password hashing**: argon2id at the OWASP minimum parameters (19 MiB memory, 2 passes, one lane). Parameters are read from the stored hash at verification, so they can be raised later without invalidating existing passwords.
- **Secrets at rest**: one-time codes and refresh tokens are stored as SHA-256 hashes. A read-only database leak does not let anyone verify an email, reset a password, or continue a session.
- **No account enumeration**: `register` and `forgot-password` answer identically for known and unknown addresses; `login` answers identically for a wrong password and an unknown address, including response timing via the decoy hash.
- **Token type separation**: a refresh token is rejected where an access token is expected and the reverse.
- **Session revocation**: logout revokes one session, logout-all revokes every session, and a password reset revokes every session. Family-wide revocation on reuse detection limits the value of a stolen refresh token.
- **Immediate account deletion effect**: `requireAuth` re-reads the user on every request, so a removed account loses access before its access token expires.
- **Error hygiene**: only `AppError` messages reach clients. Unexpected errors become a generic `500`; Mongoose validation and cast errors, duplicate keys and malformed JSON are translated to 4xx without exposing internals.
- **Input validation**: every request body is parsed by a zod schema that replaces `req.body` with normalized data; unknown fields are dropped.
- **Rate limiting**: a general limiter covers the whole API and a tighter one covers credential routes. Responses use the shared error shape and standard `RateLimit-*` headers.
- **Transport and headers**: helmet sets the usual security headers, `x-powered-by` is disabled, CORS is restricted to `CORS_ORIGINS` with credentials enabled, and JSON bodies are capped at `BODY_LIMIT`.
- **Configuration**: environment variables are validated once at startup, and the process exits rather than running half-configured.

## Known limitations

- Access tokens are stateless and cannot be revoked individually before they expire. `logout-all` and a password reset stop refreshes, so the remaining exposure is bounded by `ACCESS_TOKEN_TTL_SECONDS`.
- Rate limiting is in-memory and per process: a restart clears it, and multiple instances do not share counters. Point express-rate-limit at a shared store (Redis) before scaling out.
- `app.set('trust proxy', 1)` assumes exactly one reverse proxy in front of the app. With a different topology, `req.ip` (and therefore rate limiting) is wrong.
- Rate limits are per IP, not per account, so a distributed attack from many addresses is not throttled by them.
- There is no "change password while signed in" endpoint and no account deletion endpoint; password reset is the only way to change a password.
- The `admin` role exists in the model and in issued tokens, but no admin-only route or role-assignment endpoint exists yet.
- Emails are plain text plus simple HTML; there is no bounce handling, no retry queue, and no delivery log beyond the in-memory outbox.
- Tests cover the HTTP surface against a real in-memory MongoDB, but not real SMTP delivery, multiple app instances, or a production MongoDB cluster.
- No OpenAPI document, Dockerfile, or deployment configuration yet.

## Testing

```bash
npm test              # Jest, 30 tests
npm run test:coverage # same, with coverage
npm run typecheck     # tsc --noEmit under the strict config
npm run build         # tsc, emits dist/
```

The suite starts a real MongoDB in memory (`mongodb-memory-server`), connects Mongoose to it, builds the app with `createApp()` and drives it over HTTP with supertest. Routing, validation, middleware, error handling and persistence are exercised, not just service functions. `tests/setupEnv.ts` sets the environment before any application code is imported, disables SMTP, and raises the rate limits so the suite never limits itself.

30 tests across two suites cover:

- registration: new user, duplicate address, invalid input, unknown fields stripped
- email verification: correct code, wrong code, expired code, unknown address, malformed code
- login: unverified account, wrong password vs unknown address, token pair, malformed email
- `/auth/me`: valid token, missing token, malformed token, refresh token presented as access token
- refresh: rotation, replay revoking the family, token type confusion, deleted user
- logout: one session, every session, authentication required
- password reset: same answer for known and unknown addresses, successful reset revoking sessions, reused code, attempt limit
- error handling: unknown route, malformed JSON
- rate limiter: `429` in the shared error shape

Not covered: real SMTP delivery, a browser client, shared rate-limit storage across instances, and production MongoDB behaviour.

## Reusing the auth module

The module needs Express, Mongoose, zod, argon2, jsonwebtoken, nodemailer and express-rate-limit, plus the shared helpers it imports.

1. Copy these into the target project:

```
src/modules/auth/     the module itself
src/common/           AppError, error handler, validate, rate limit, asyncHandler, crypto, logger
src/config/env.ts     settings, validated with zod (keep it or merge into your own config)
src/config/database.ts
```

2. Install the dependencies:

```bash
npm install express mongoose zod argon2 jsonwebtoken nodemailer express-rate-limit helmet cors dotenv
npm install -D typescript ts-node @types/express @types/node @types/jsonwebtoken @types/nodemailer
```

3. Provide the environment variables from `.env.example`. Only `MONGODB_URI`, `ACCESS_TOKEN_SECRET` and `REFRESH_TOKEN_SECRET` are required.

4. Mount the router and the error handler:

```ts
import express from 'express';
import { authRouter } from './modules/auth/auth.routes';
import { errorHandler, notFoundHandler } from './common/middleware/errorHandler';

const app = express();
app.use(express.json({ limit: '16kb' }));
app.use('/auth', authRouter);
app.use(notFoundHandler);
app.use(errorHandler); // must stay last
```

5. Protect a route:

```ts
import { requireAuth } from './modules/auth/auth.middleware';

app.get('/posts', requireAuth, (req, res) => {
  res.json({ authorId: req.user!.id });
});
```

`req.user` is declared in `src/modules/auth/auth.types.ts`, which takes effect as soon as the file is part of the project's `tsconfig` `include`.

What to adapt:

- **User fields**: `auth.model.ts` holds `email`, `passwordHash`, `role` and `isEmailVerified`. Add profile fields there, or keep this model and reference it from other modules.
- **Email copy**: subject lines and bodies live in `src/modules/auth/email/templates.ts`.
- **Route prefix**: `app.use('/auth', authRouter)` is a choice, not a requirement.
- **Token lifetimes, code rules, rate limits**: all environment variables, no code change.

What to leave alone: `auth.tokens.ts`, `refresh-token.model.ts`, `otp.model.ts` and `auth.service.ts` implement the security properties above. Changing them casually is how rotation, reuse detection, hashed secrets and enumeration resistance get lost.

## Roadmap

Authentication is milestone 1. The social features come next, each finished with validation, error handling and tests before the following one starts:

1. **Auth** - done
2. **Profiles and posts**: user profile fields, post creation, image uploads
3. **Follow graph and feed**: follow/unfollow, a paginated feed
4. **Engagement**: likes, comments, notifications
5. **Chat and search**: direct messages, user and post search
6. **Operations**: Docker image, CI pipeline, deployment, shared rate-limit and cache store

## License

MIT
