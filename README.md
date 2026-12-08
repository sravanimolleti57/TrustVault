# TrustVault

TrustVault is a private document application being developed for the SnovaSys hackathon. Phase 3 delivers account registration, login, logout, persistent server-side sessions, private document uploads, owner-only retrieval, and a responsive UI. Public sharing is not implemented.

## Technology

- Frontend: React, Vite, Bootstrap, React Router
- Backend: Node.js 22+, Express 5
- Database and sessions: MongoDB Atlas, MongoDB-backed `express-session` store
- Authentication: bcrypt password hashing, input validation, persistent login rate limiting
- Document storage: private persistent filesystem storage with MongoDB metadata and owner-scoped access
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
| `DOCUMENT_STORAGE_DIR` | No | Private document storage directory. Defaults to `server/private-storage`; must not be inside the frontend, `public`, or `static` directories. |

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
| `POST` | `/api/documents` | Authenticated | Accepts multipart form data with one `file` field. Supports PDF, PNG, and JPEG up to 10 MB; returns private metadata. |
| `GET` | `/api/documents` | Authenticated | Lists the current user's documents only. |
| `GET` | `/api/documents/:id` | Authenticated, owner only | Returns document metadata; another owner's or unknown IDs return the same `404`. |
| `GET` | `/api/documents/:id/content` | Authenticated, owner only | Streams the file as an attachment with `nosniff` and `no-store`; no public download URL is created. |

Passwords must be at least 12 characters and no more than bcrypt's 72-byte input limit. Registration normalizes the name and email, and rejects client-supplied role or ID fields. Registration does not automatically sign the user in.

## Security architecture and current status

- Passwords are hashed with bcrypt (cost 12); only the hash is stored and it is never returned by the API.
- Sessions use `express-session` with the MongoDB-backed `connect-mongo` store, a 12-hour lifetime, and a required environment-provided secret. Cookies are `HttpOnly`, `SameSite=Lax`, and `Secure` in production.
- Login regenerates the session ID before assigning the server-verified user ID. Authenticated requests reload the user and role from MongoDB; client-provided IDs and roles are not trusted. New accounts always receive the `user` role. Admin elevation is out-of-band; the registration API cannot create admins.
- Login attempts are limited to five per IP per 15 minutes using MongoDB-backed counters. Store failures fail closed rather than bypassing the limiter.
- Each successful login writes exactly one `login` audit event in a MongoDB transaction. The event includes actor, nullable document ID, timestamp, and non-secret method details. Events are linked with a deterministic SHA-256 hash chain and concurrent writes serialize through a transactionally updated chain state. Passwords, session IDs, and session secrets are excluded.
- The app has no audit-management API yet. No protection from privileged database administrators is claimed.

- Uploaded files are stored under `DOCUMENT_STORAGE_DIR`, outside the frontend and static directories, with unpredictable 256-bit storage keys. Original filenames are metadata only and are never used as filesystem paths.
- Uploads are limited to 10 MB and PDF, PNG, and JPEG extensions. The server checks the file signature against the extension, ignores the client-provided MIME type, and rejects path separators and control characters in filenames.
- Document IDs are random UUIDs. Every list, metadata, and content query is scoped to the authenticated owner. Invalid and unauthorized document IDs return the same `404` response.
- Document files are private by default, are never exposed via static middleware or a public URL, and are served only through the authenticated owner-checked content endpoint. Responses use attachment disposition, `nosniff`, and `no-store`.
- MongoDB stores document ID, owner ID, original filename, random storage key, detected MIME type, byte size, upload timestamp, and private status. Each completed upload appends exactly one `document_upload` event to the existing hash-chained audit log.
- Configure `DOCUMENT_STORAGE_DIR` to a persistent private disk in production. The default local directory is ignored by Git. Protect filesystem and database backups with the same care as the uploaded documents.

Document sharing, malware scanning, encryption at rest, and complete production deployment are not implemented. Continue to treat the project as under development.

## Tests and build

```powershell
npm test
npm run build
npm audit
```

The authentication and document integration tests use a temporary MongoDB replica set. They check registration and login security, sessions and rate limiting, audit-chain integrity, upload validation, storage privacy, owner-only listing and retrieval, upload auditing, unauthorized access, ID guessing, and path traversal attempts.

## Deployment

Deployment is not configured. Render is the intended host because its web services can use persistent disks; MongoDB Atlas supplies the database and session store. Set `NODE_ENV=production`, `MONGODB_URI`, `MONGODB_DB_NAME`, `SESSION_SECRET`, and `DOCUMENT_STORAGE_DIR` through the host's environment settings. Mount the document directory on a persistent private disk, outside all public/static roots. The Express server does not serve the built client, and this is not yet a complete production deployment. Never expose the private-storage mount through static-file serving or a public bucket.
