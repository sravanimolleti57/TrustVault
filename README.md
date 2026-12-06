# TrustVault

TrustVault is a document-sharing application being developed for the SnovaSys hackathon. Phase 2 delivers account registration, login, logout, persistent server-side sessions, and a responsive authentication UI. Document upload and sharing are not implemented yet; do not store sensitive documents in this application.

## Technology

- Frontend: React, Vite, Bootstrap, React Router
- Backend: Node.js 22+, Express 5
- Database and sessions: MongoDB Atlas, MongoDB-backed `express-session` store
- Authentication: bcrypt password hashing, input validation, persistent login rate limiting
- Target deployment: Render web service with a persistent private disk, backed by MongoDB Atlas

## Requirements

- Node.js 22 or newer and npm 10 or newer
- A MongoDB Atlas replica-set URI (transactions are used for the login audit chain)
- A session secret with at least 32 bytes of entropy

## Install and run

```powershell
npm install
Copy-Item .env.example .env
node -e "console.log(require('node:crypto').randomBytes(48).toString('base64url'))"
```

Copy the generated value into `SESSION_SECRET` in `.env`, set `MONGODB_URI` to your Atlas connection string, then run:

```powershell
npm run dev
```

The Vite development server is available at `http://127.0.0.1:5173` and proxies `/api` requests to Express at `http://127.0.0.1:3000`. Registration and login require a reachable MongoDB replica set.

## Environment configuration

| Variable | Required | Purpose |
| --- | --- | --- |
| `PORT` | No | Express port; defaults to `3000`. |
| `NODE_ENV` | Production | Set to `production` in deployment to enable secure cookies and the one-proxy trust setting. |
| `MONGODB_URI` | Yes | MongoDB Atlas connection URI. |
| `MONGODB_DB_NAME` | Yes | Database name, default example is `trustvault`. |
| `SESSION_SECRET` | Yes | At least 32 bytes; generate a unique value and keep it out of source control. |

`.env` is ignored by Git. `.env.example` contains variable names only; never commit credentials or real secrets.

## API

All request and response bodies use JSON unless noted.

| Method | Path | Access | Purpose |
| --- | --- | --- | --- |
| `GET` | `/api/health` | Public | API process health. |
| `POST` | `/api/auth/register` | Public | Accepts `{ "name", "email", "password" }`; creates a `user` account and returns its public profile. Duplicate normalized emails return `409`. |
| `POST` | `/api/auth/login` | Public, rate-limited | Accepts `{ "email", "password" }`; on success regenerates the session and returns the public profile. Invalid credentials return `401`; throttled requests return `429`. |
| `GET` | `/api/auth/me` | Authenticated | Reads the current account and role from MongoDB. |
| `POST` | `/api/auth/logout` | Authenticated | Destroys the stored session and expires the session cookie; returns `204`. |

Passwords must be at least 12 characters and no more than bcrypt's 72-byte input limit. Registration normalizes the name and email, and rejects client-supplied role or ID fields. Registration does not automatically sign the user in.

## Security architecture and current status

- Passwords are hashed with bcrypt (cost 12); only the hash is stored and it is never returned by the API.
- Sessions use `express-session` with the MongoDB-backed `connect-mongo` store, a 12-hour lifetime, and a required environment-provided secret. Cookies are `HttpOnly`, `SameSite=Lax`, and `Secure` in production.
- Login regenerates the session ID before assigning the server-verified user ID. Authenticated requests reload the user and role from MongoDB; client-provided IDs and roles are not trusted. New accounts always receive the `user` role. Admin elevation is out-of-band; the registration API cannot create admins.
- Login attempts are limited to five per IP per 15 minutes using MongoDB-backed counters. Store failures fail closed rather than bypassing the limiter.
- Each successful login writes exactly one `login` audit event in a MongoDB transaction. The event includes actor, nullable document ID, timestamp, and non-secret method details. Events are linked with a deterministic SHA-256 hash chain and concurrent writes serialize through a transactionally updated chain state. Passwords, session IDs, and session secrets are excluded.
- The app has no audit-management API yet. No protection from privileged database administrators is claimed.

Authentication is implemented, but document routes, document permissions, upload handling, and complete production deployment are not. Continue to treat the project as under development.

## Tests and build

```powershell
npm test
npm run build
npm audit
```

The authentication integration test uses a temporary MongoDB replica set and checks registration, duplicate emails, password hashing, valid and invalid login, unauthenticated access, session rotation, logout invalidation, persistence after recreating the app and session store, role handling, rate limiting, and login audit-chain integrity including concurrent logins.

## Deployment

Deployment is not configured. Render is the intended host because its web services can use persistent disks; MongoDB Atlas supplies the database and session store. When deployment is implemented, set `NODE_ENV=production`, `MONGODB_URI`, `MONGODB_DB_NAME`, and a unique `SESSION_SECRET` through Render's environment settings. The current Express server does not yet serve the built client or use a private document disk, so this is not yet a complete production deployment. Do not expose a future private-storage mount through static-file serving or a public bucket.
