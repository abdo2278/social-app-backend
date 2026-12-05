# social-app-backend

Backend for a social app, built one feature at a time.

**Milestone 1: authentication.** A complete, self-contained auth module in TypeScript: email/password registration with email verification, login, JWT access tokens, rotating refresh tokens with reuse detection, logout, logout everywhere, and password reset by emailed one-time code.

The module has no idea what the rest of the app does, so the same folder can be dropped into another Express + TypeScript project (see [Reusing the auth module](#reusing-the-auth-module)).

---

## Stack

| Concern | Choice |
| --- | --- |
| Language | TypeScript 5, `strict` mode (plus `noUncheckedIndexedAccess`, `noUnusedLocals`, `noUnusedParameters`) |
| HTTP | Express 4 |
| Database | MongoDB via Mongoose 8 |
| Validation | zod 3, at the edge of every route |
| Passwords | argon2id (`argon2`) |
| Tokens | `jsonwebtoken`: short-lived access JWT + rotating refresh JWT stored (hashed) in MongoDB |
| Email | nodemailer, with a console fallback when no SMTP is configured |
| Rate limiting | `express-rate-limit` |
| Tests | Jest + ts-jest + supertest + mongodb-memory-server |

---

## Project structure

```
src/
  app.ts                     builds the Express app (no listening) so tests can drive it
  server.ts                  process entry point: connect to Mongo, listen, shut down cleanly
  config/
    env.ts                   every setting read from environment variables, validated at boot
    database.ts              connect / disconnect helpers
  common/
    errors/AppError.ts       error type that is safe to show to a client
    middleware/errorHandler.ts central error handler: one response shape for everything
    middleware/validate.ts   zod validation middleware
    middleware/rateLimit.ts  rate limiter factory
    utils/                   asyncHandler, hashing helpers, tiny logger
  modules/
    auth/
      auth.routes.ts         route table (the only file that knows URLs)
      auth.controller.ts     HTTP in / HTTP out, no business logic
      auth.service.ts        the actual rules: register, login, codes, reset
      auth.tokens.ts         sign, verify, rotate and revoke tokens
      auth.model.ts          User schema
      refresh-token.model.ts one document per issued refresh token (rotation + reuse detection)
      otp.model.ts           one-time codes, stored hashed
      auth.validation.ts     zod schemas for every request body
      auth.middleware.ts     requireAuth (Bearer access token)
      auth.types.ts          payload types and the `req.user` declaration
      email/                 mailer + email templates
tests/
  auth.test.ts               30 tests over the real HTTP surface and a real mongod
  rateLimit.test.ts
```

Rule of thumb: **routes know URLs, controllers know HTTP, services know rules, models know storage.** Nothing outside `src/modules/auth` contains auth logic, and `src/modules/auth` imports nothing from a future `posts` or `users` module.

---

## Quick start

Requirements: Node.js 20+, MongoDB running locally (or a connection string to Atlas).

```bash
git clone <this repo>
cd social-app-backend
npm install

cp .env.example .env
# edit .env: set MONGODB_URI and the two token secrets

npm run dev          # ts-node-dev, reloads on change
```

Build and run the compiled output:

```bash
npm run build
npm start
```

Health check: `GET http://localhost:3000/health` → `{"status":"ok"}`.

Generate the two secrets with:

```bash
node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"
```

Run it twice: access and refresh secrets must be long and different. The server refuses to start if either is shorter than 32 characters.

### Emails in development

With `SMTP_HOST` empty, nothing is sent: the email is printed to the terminal and kept in an in-memory outbox, so you can read the 6-digit code while developing. Set `SMTP_HOST` / `SMTP_PORT` / `SMTP_USER` / `SMTP_PASS` to send for real.

---

## Environment variables

| Variable | Required | Default | Meaning |
| --- | --- | --- | --- |
| `NODE_ENV` | no | `development` | `development`, `test` or `production` |
| `PORT` | no | `3000` | HTTP port |
| `MONGODB_URI` | **yes** | – | MongoDB connection string |
| `ACCESS_TOKEN_SECRET` | **yes** | – | 32+ characters, signs access tokens |
| `REFRESH_TOKEN_SECRET` | **yes** | – | 32+ characters, signs refresh tokens |
| `ACCESS_TOKEN_TTL_SECONDS` | no | `900` | Access token lifetime (15 minutes) |
| `REFRESH_TOKEN_TTL_DAYS` | no | `30` | Refresh token lifetime |
| `OTP_TTL_MINUTES` | no | `10` | How long a one-time code stays valid |
| `OTP_MAX_ATTEMPTS` | no | `5` | Wrong guesses before a code is locked |
| `OTP_RESEND_COOLDOWN_SECONDS` | no | `60` | Minimum gap between codes to one address |
| `PASSWORD_MIN_LENGTH` | no | `8` | Never lower than 8 |
| `RATE_LIMIT_WINDOW_MINUTES` | no | `15` | Rate limit window |
| `RATE_LIMIT_MAX` | no | `300` | Requests per window, per IP |
| `AUTH_RATE_LIMIT_MAX` | no | `20` | Requests per window on credential routes |
| `CORS_ORIGINS` | no | – | Comma separated allowed origins |
| `SMTP_HOST` / `SMTP_PORT` / `SMTP_SECURE` / `SMTP_USER` / `SMTP_PASS` | no | – | SMTP delivery |
| `MAIL_FROM` | no | `No Reply <no-reply@example.com>` | From header |
| `BODY_LIMIT` | no | `16kb` | Max JSON body size |
| `LOG_LEVEL` | no | `info` | `debug`, `info`, `warn`, `error` |

Configuration is validated once at startup. A missing secret stops the process with a list of what is wrong, instead of failing later on the first request.

---

## API

Base path: `/auth`. All requests and responses are JSON.

### Error shape

Every error, from any layer, looks the same:

```json
{
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "Request validation failed",
    "details": [{ "field": "email", "message": "Enter a valid email address" }]
  }
}
```

| Status | When |
| --- | --- |
| 400 | Malformed input that zod cannot describe, bad JSON, bad one-time code |
| 401 | Missing/expired/invalid token, wrong credentials, reused refresh token |
| 403 | Correct password but the email is not verified |
| 404 | Unknown route |
| 409 | Unique constraint hit (generic, no field names) |
| 422 | Validation failed (with `details`) |
| 429 | Rate limit, or too many wrong code attempts |
| 500 | Anything unexpected. Logged with a stack; the client gets `Something went wrong` |

### Endpoints

| Method | Path | Auth | Body | Success |
| --- | --- | --- | --- | --- |
| POST | `/auth/register` | – | `email`, `password` | 202 |
| POST | `/auth/verify-email` | – | `email`, `code` | 200 |
| POST | `/auth/login` | – | `email`, `password` | 200 + tokens |
| POST | `/auth/refresh` | – | `refreshToken` | 200 + tokens |
| POST | `/auth/logout` | – | `refreshToken` | 204 |
| POST | `/auth/logout-all` | Bearer | – | 204 |
| POST | `/auth/forgot-password` | – | `email` | 202 |
| POST | `/auth/reset-password` | – | `email`, `code`, `password` | 200 |
| GET | `/auth/me` | Bearer | – | 200 + user |

"Bearer" means `Authorization: Bearer <accessToken>`.

### Walkthrough

Register:

```bash
curl -i -X POST http://localhost:3000/auth/register \
  -H 'Content-Type: application/json' \
  -d '{"email":"you@example.com","password":"CorrectHorse1"}'
```

```
202 Accepted
{"message":"If that address can be registered, a verification code is on its way."}
```

Read the 6-digit code from the console (or the email) and verify:

```bash
curl -X POST http://localhost:3000/auth/verify-email \
  -H 'Content-Type: application/json' \
  -d '{"email":"you@example.com","code":"123456"}'
```

Log in:

```bash
curl -X POST http://localhost:3000/auth/login \
  -H 'Content-Type: application/json' \
  -d '{"email":"you@example.com","password":"CorrectHorse1"}'
```

```json
{
  "tokenType": "Bearer",
  "accessToken": "eyJhbGciOi...",
  "accessTokenExpiresIn": 900,
  "refreshToken": "eyJhbGciOi...",
  "refreshTokenExpiresAt": "2027-01-04T12:00:00.000Z"
}
```

Call a protected route:

```bash
curl http://localhost:3000/auth/me -H "Authorization: Bearer $ACCESS_TOKEN"
```

```json
{
  "user": {
    "id": "674f...",
    "email": "you@example.com",
    "role": "user",
    "isEmailVerified": true,
    "createdAt": "2026-12-05T12:00:00.000Z"
  }
}
```

Refresh (each call returns a **new** refresh token; the old one stops working):

```bash
curl -X POST http://localhost:3000/auth/refresh \
  -H 'Content-Type: application/json' \
  -d '{"refreshToken":"eyJhbGciOi..."}'
```

Password reset:

```bash
curl -X POST http://localhost:3000/auth/forgot-password \
  -H 'Content-Type: application/json' -d '{"email":"you@example.com"}'

curl -X POST http://localhost:3000/auth/reset-password \
  -H 'Content-Type: application/json' \
  -d '{"email":"you@example.com","code":"123456","password":"NewPassword9"}'
```

---

## How the auth flows work

### Register → verify → login

1. `POST /auth/register` hashes the password with argon2id and stores the user with `isEmailVerified: false`.
2. A 6-digit code is generated with `crypto.randomInt`, stored as a SHA-256 hash with an expiry, and emailed.
3. `POST /auth/verify-email` checks the code, burns it, and marks the account verified.
4. Login refuses an unverified account with `403 EMAIL_NOT_VERIFIED`.

If the address already has an **unverified** account, registering again re-sends a code (subject to the resend cooldown). That is also how a user recovers a lost verification email, so there is no separate "resend" endpoint.

### Tokens

- **Access token**: JWT, 15 minutes, signed with `ACCESS_TOKEN_SECRET`, carries `sub` (user id), `role`, `type: "access"` and a unique `jti`. Sent in the `Authorization` header. Never stored server-side.
- **Refresh token**: JWT, 30 days, signed with `REFRESH_TOKEN_SECRET`, carries `sub`, `type: "refresh"`, `jti` and `family`.

Each issued refresh token has a document in `refreshtokens` holding its SHA-256 hash, its family and its state. A database leak therefore yields no usable token.

`requireAuth` re-reads the user from the database on every request, so deleting an account or changing a role takes effect immediately, not 15 minutes later.

### Rotation and reuse detection

`POST /auth/refresh`:

1. Verify the JWT signature, expiry and `type`.
2. Load the stored token by `jti`. Unknown → `401`.
3. Already revoked → someone replayed a used token: revoke the **whole family** (every token descended from that login) and answer `401 REFRESH_TOKEN_REUSED`.
4. Hash mismatch → same treatment.
5. Mark the old token revoked with a conditional update (`revokedAt: null`), so two concurrent refreshes cannot both succeed: the loser is treated as a replay.
6. Issue a new pair in the same family and record `replacedByJti` on the old one.

A stolen refresh token is only useful until the real client refreshes; after that, either the thief or the client trips reuse detection and the whole session dies. This is why the client must store the new refresh token from every refresh response and never refresh twice in parallel with the same token.

### Logout

- `POST /auth/logout` with a refresh token revokes that one session. It is idempotent.
- `POST /auth/logout-all` with an access token revokes every session of the user (all devices).
- A password reset revokes every session too, since a reset means the old sessions are no longer trusted.

### One-time codes

- 6 digits, generated with `crypto.randomInt`, stored only as a SHA-256 hash.
- Expire after `OTP_TTL_MINUTES` (and are removed by a Mongo TTL index).
- Single use: consuming a code marks it used.
- Wrong guesses are counted; after `OTP_MAX_ATTEMPTS` the code answers `429` and a new one has to be requested.
- One live code per user and purpose, enforced by a unique index.
- Requesting a new code before `OTP_RESEND_COOLDOWN_SECONDS` passes is silently skipped, so the endpoint cannot be used to flood an inbox.

---

## Security decisions, and why

- **No account enumeration.** `register` and `forgot-password` always answer the same way, whatever the address. Login answers `Invalid email or password` for both "no such user" and "wrong password", and hashes a decoy password when no user matches so the response time is the same too.
- **Passwords** are hashed with argon2id at the OWASP minimum settings. The plain password is never logged or returned; `passwordHash` is `select: false`, so a query has to ask for it explicitly.
- **Codes and refresh tokens** are stored hashed. A read-only database leak does not let anyone verify an email, reset a password, or continue a session.
- **Token type confusion** is rejected: a refresh token is not accepted as an access token, and the reverse.
- **Roles cannot be self-assigned.** zod strips unknown body fields, so `{"role":"admin"}` on register has no effect.
- **Errors** never leak internals: unexpected errors become a generic 500 and are logged with a stack on the server only. Mongoose cast errors, duplicate keys and JSON parse failures are translated to 4xx.
- **Rate limiting** applies to the whole API and a tighter budget to credential routes (`AUTH_RATE_LIMIT_MAX`), which blunts password guessing and email flooding. It is per IP and in-memory, so it is per instance; point `express-rate-limit` at Redis when you run more than one instance.
- **Helmet** sets the usual security headers; JSON bodies are capped at `BODY_LIMIT`.
- **Secrets** live only in `.env`, which is git-ignored. `.env.example` documents every variable with no real values.

Known limits, stated plainly:

- Access tokens cannot be revoked individually before they expire (max 15 minutes). `logout-all` stops refreshes, so the exposure is bounded.
- `app.set('trust proxy', 1)` assumes one reverse proxy in front of the app. Change it if your deployment differs, otherwise `req.ip` (and rate limiting) can be spoofed or grouped wrongly.
- Rate limiting is in-memory; a restart clears it.

---

## Tests

```bash
npm test              # 30 tests
npm run test:coverage
npm run typecheck     # tsc --noEmit, strict
npm run build         # tsc, emits dist/
```

The suite runs against a real MongoDB started in memory by `mongodb-memory-server` and drives the app through HTTP with supertest, so routing, validation, middleware and error handling are all exercised, not just service functions.

Covered:

- registration, duplicate registration, invalid input, unknown fields stripped
- email verification, wrong code, expired code, unknown address
- login before verification, wrong password vs unknown address (identical responses), token pair
- `/auth/me` with a valid token, no token, garbage token, and a refresh token
- refresh rotation, replay of a used token revoking the family, access-token-as-refresh rejection, deleted user
- logout (one session) and logout-all (every session)
- forgot/reset password, reused reset code, too many wrong attempts, sessions revoked after reset
- error shape for unknown routes and malformed JSON
- the rate limiter returning 429 in the shared error shape

Not covered by automated tests: real SMTP delivery, a real browser client, multiple app instances sharing a rate-limit store, and production Mongo (Atlas) behaviour.

---

## Reusing the auth module

The auth module only needs Express, Mongoose, zod, argon2, jsonwebtoken, nodemailer and express-rate-limit. To move it into another project:

1. Copy these folders/files:

```
src/modules/auth/            # the module itself
src/common/                  # AppError, error handler, validate, rate limit, asyncHandler, crypto, logger
src/config/env.ts            # settings (keep or merge into your config)
```

2. Install the dependencies:

```bash
npm install express mongoose zod argon2 jsonwebtoken nodemailer express-rate-limit helmet cors
npm install -D typescript ts-node @types/express @types/node @types/jsonwebtoken @types/nodemailer
```

3. Add the variables from [.env.example](.env.example) that you need (`MONGODB_URI`, `ACCESS_TOKEN_SECRET`, `REFRESH_TOKEN_SECRET` are the only required ones).

4. Mount the router and the error handler:

```ts
import { authRouter } from './modules/auth/auth.routes';
import { errorHandler, notFoundHandler } from './common/middleware/errorHandler';

app.use(express.json({ limit: '16kb' }));
app.use('/auth', authRouter);
app.use(notFoundHandler);
app.use(errorHandler);   // must be last
```

5. Protect a route:

```ts
import { requireAuth } from './modules/auth/auth.middleware';

app.get('/posts', requireAuth, (req, res) => {
  res.json({ authorId: req.user!.id });
});
```

`req.user` is typed by `src/modules/auth/auth.types.ts`, which is picked up automatically as long as the file is part of your `tsconfig` `include`.

What to change when adapting it:

- **User model fields.** `src/modules/auth/auth.model.ts` has `email`, `passwordHash`, `role`, `isEmailVerified`. Add profile fields there, or keep this model and reference it from your other modules.
- **Email branding.** `src/modules/auth/email/templates.ts` holds the subject lines and copy.
- **Route prefix.** `app.use('/auth', authRouter)` is a choice, not a requirement.
- **Token lifetimes, OTP rules, rate limits.** All environment variables; no code change needed.

What to leave alone: `auth.tokens.ts`, `refresh-token.model.ts`, `otp.model.ts` and `auth.service.ts` implement the security properties above (rotation, reuse detection, hashed secrets, no enumeration). Changing them casually is how these properties get lost.

---

## Next milestones

The project grows one feature at a time, each finished (validation, errors, tests, docs) before the next starts:

1. **Auth** — done
2. Users and profiles, post creation with uploads
3. Follow and feed with pagination
4. Likes, comments, notifications
5. Chat, search, Docker, deployment

---

## License

MIT
