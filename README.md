# TrustVault

TrustVault is a private document application being developed for the SnovaSys hackathon. Phase 7 delivers a responsive security dashboard and navigation over account registration, login, persistent server-side sessions, private uploads, owner-scoped sharing, immediate revocation, and tamper-evident audit logs. Documents are never made public.

## Technology

- Frontend: React, Vite, Bootstrap, React Router
- Backend: Node.js 22+, Express 5
- Database and sessions: MongoDB Atlas, MongoDB-backed `express-session` store
- Authentication: bcrypt password hashing, input validation, persistent login rate limiting
- Document storage: private persistent filesystem storage with MongoDB metadata and owner-scoped access
- Target deployment: Vercel static frontend and Render API with a persistent private disk, backed by MongoDB Atlas

## Requirements

- Node.js 22 or newer and npm 10 or newer
- A MongoDB Atlas replica-set URI (transactions are used for security-action auditing and the audit chain)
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
| `NODE_ENV` | Production | Set to `production` in deployment to enable secure cookies and the loopback proxy default. |
| `TRUSTED_PROXY_ADDRESSES` | No | Comma-separated trusted reverse-proxy IPs/CIDRs. Production defaults to `loopback`; configure actual remote proxy addresses and require the proxy to sanitize forwarded headers before deployment. Untrusted forwarded headers are ignored. |
| `TRUSTED_PROXY_HOPS` | No | Optional fixed proxy-hop count, for deployments such as Render where the proxy topology is fixed. Use `1` only when the platform sanitizes forwarded headers and requests pass through exactly one proxy. This takes precedence over `TRUSTED_PROXY_ADDRESSES`. |
| `CORS_ALLOWED_ORIGINS` | No | Comma-separated exact browser origins allowed to call the API with credentials. Production defaults include `https://trustvault-sage-phi.vercel.app`, `https://trust-vault-cocl.vercel.app`, and `https://trust-vault-prn7.vercel.app`; development defaults include `http://127.0.0.1:5173` and `http://localhost:5173`. Configure additional production origins explicitly, without paths or wildcard values. |
| `MONGODB_URI` | Yes | MongoDB Atlas connection URI. |
| `MONGODB_DB_NAME` | Yes | Exact MongoDB database name. The URI in `.env` does not specify a database path; use the existing project database name `TrustVault` exactly, including case. |
| `SESSION_SECRET` | Yes | At least 32 bytes; generate a unique value and keep it out of source control. |
| `DOCUMENT_STORAGE_DIR` | No | Private document storage directory. Defaults to `server/private-storage`; must not be inside the frontend, `public`, or `static` directories. |
| `VITE_API_URL` | Vercel | Public HTTPS API origin, e.g. `https://your-api.onrender.com` (optionally ending in `/api`). Vite embeds it at build time. Leave it empty locally to use the Vite proxy. |

`.env` is ignored by Git. `.env.example` contains variable names only; never commit credentials or real secrets.

## API

All request and response bodies use JSON unless noted.

| Method | Path | Access | Purpose |
| --- | --- | --- | --- |
| `GET` | `/api/health` | Public | API and MongoDB readiness; returns `200` with `database: "connected"` or `503` with `database: "unavailable"`. |
| `POST` | `/api/auth/register` | Public | Accepts `{ "name", "email", "password" }`; creates a `user` account and returns its public profile. Duplicate normalized emails return `409`. |
| `POST` | `/api/auth/login` | Public, rate-limited | Accepts `{ "email", "password" }`; on success regenerates the session and returns the public profile. Invalid credentials return `401`; throttled requests return `429`. |
| `GET` | `/api/auth/me` | Authenticated | Reads the current account and role from MongoDB. |
| `POST` | `/api/auth/logout` | Authenticated | Destroys the stored session and expires the session cookie; returns `204`. |
| `POST` | `/api/documents` | Authenticated | Accepts multipart form data with one `file` field. Supports PDF, PNG, and JPEG up to 10 MB; returns private metadata. |
| `GET` | `/api/documents` | Authenticated | Lists documents owned by the current user and documents actively shared with them. |
| `GET` | `/api/documents/:id` | Authenticated, owner or active recipient | Returns document metadata; unknown and unauthorized IDs return the same `404`. |
| `GET` | `/api/documents/:id/view` | Authenticated, owner or active recipient | Streams an inline preview. `view` and `download` grants may view; no public URL is created. |
| `GET` | `/api/documents/:id/content` | Authenticated, owner or `download` recipient | Streams an attachment with `nosniff` and `no-store`. A `view` grant receives `403`. |
| `GET` | `/api/documents/:id/shares` | Owner or admin | Lists active recipients and their permissions. |
| `POST` | `/api/documents/:id/shares` | Owner or admin | Accepts `{ "email", "permission" }`; the email must belong to a registered user and permission must be exactly `view` or `download`. Re-sharing creates, updates, or reactivates the recipient's grant. |
| `PATCH` | `/api/documents/:id/shares/:recipientId` | Owner or admin | Accepts `{ "permission" }` to change an active grant. |
| `DELETE` | `/api/documents/:id/shares/:recipientId` | Owner or admin | Revokes an active grant immediately; returns `204`. |
| `GET` | `/api/audit` | Authenticated; own login events and events for owned documents, or all events for an admin | Returns up to 200 authorized recent events, the full-chain verification result, and per-event verification status. There are no audit create, update, or delete endpoints. |
| `GET` | `/api/dashboard` | Authenticated | Returns live counts for owned documents, documents actively shared with others, and documents actively shared with the current user. |
| `GET` | `/api/admin/dashboard` | Admin | Returns live platform totals for users, documents, active shares, and audit events. |

Passwords must be at least 12 characters and no more than bcrypt's 72-byte input limit. Registration normalizes the name and email, and rejects client-supplied role or ID fields. Registration does not automatically sign the user in.

## Security architecture and current status

- Passwords are hashed with bcrypt (cost 12); only the hash is stored and it is never returned by the API.
- Sessions use `express-session` with the MongoDB-backed `connect-mongo` store, a 12-hour lifetime, and a required environment-provided secret. Cookies are `HttpOnly`; production cookies use `SameSite=None; Secure` for the separately hosted Vercel frontend and Render API.
- Every unsafe HTTP method requires a valid `Origin` matching the API origin or an exact `CORS_ALLOWED_ORIGINS` entry; missing, `null`, malformed, and untrusted origins receive `403`. Credentialed CORS responses reflect only trusted origins, and preflight methods/headers are explicitly restricted. The development Vite proxy changes the upstream `Host`, so its browser origin must be configured; production permits only exact frontend origins.
- Login regenerates the session ID before assigning the server-verified user ID. Authenticated requests reload the user and role from MongoDB; client-provided IDs and roles are not trusted. New accounts always receive the `user` role. Admin elevation is out-of-band; the registration API cannot create admins.
- Login attempts are limited to five per IP per 15 minutes using MongoDB-backed counters. Store failures fail closed rather than bypassing the limiter.
- Every successful login, upload, share or permission change, revoke, inline content view, and download creates exactly one audit event. Entries have a UUID event ID, server-generated timestamp, authenticated actor, action, nullable document ID, non-sensitive event metadata, previous hash, and current hash. Request bodies cannot set audit actors or timestamps.
- Audit entries use recursively key-sorted JSON serialization and SHA-256. A single MongoDB audit-chain head is advanced in the same transaction as each event insert; concurrent writers contend on that head and transaction retries serialize them. Upload metadata, share changes, and revocations are committed atomically with their events. Login is reported successful only after its event commits; failed login auditing destroys its newly saved session. View/download events commit before any file bytes are streamed, and a failed mandatory audit write returns an error without sending the file.
- `verifyAuditChain` verifies every sequence, previous-hash link, event hash, event ID uniqueness, and the stored chain head. `GET /api/audit` is read-only: ordinary users see their own login events and events for their documents; admins can read all audit events. The dashboard shows actor, action, document, timestamp, and verification state. The API has no audit modification or deletion routes.
- The hash chain provides tamper evidence, not absolute protection from a privileged database administrator who can rewrite the events and head consistently. There is no independent external audit anchor.

- The React app shell checks the server-side session with `GET /api/auth/me`; authentication is never sourced from `localStorage`. Its sidebar links to Overview, My Documents, Shared With Me, Upload, Audit Logs, and Profile. Admin Dashboard appears only for users whose current server-loaded role is `admin`.
- The dashboard cards and admin metrics come from the authenticated `/api/dashboard` and admin-only `/api/admin/dashboard` endpoints. Recent activity comes from the authorized audit API; no sample or hard-coded dashboard counts are shown.
- My Documents and Shared With Me are separate views over the backend's current authorized document list. Access labels distinguish owner, view-only, and download access. Document details link to dedicated Share Document and Manage Permissions pages; recipient-specific actions are hidden in the UI while all permissions continue to be enforced by server routes.
- Permission changes and revocations use the existing document share APIs. Revocation has a confirmation dialog explaining its immediate effect and that already delivered bytes cannot be recalled. Upload, share, permissions, audit, profile, and admin pages display loading, empty, and error states where applicable.

- Uploaded files are stored under `DOCUMENT_STORAGE_DIR`, outside the frontend and static directories, with unpredictable 256-bit storage keys. Original filenames are metadata only and are never used as filesystem paths.
- Uploads are limited to 10 MB and PDF, PNG, and JPEG extensions. The server checks the file signature against the extension, ignores the client-provided MIME type, and rejects path separators and control characters in filenames.
- Document IDs are random UUIDs. Lists include only owned documents and documents with a current active grant; metadata and content operations authorize the current owner or active recipient. Unknown and unshared IDs return the same `404`; an active `view` grant receives `403` for download.
- A centralized server authorization service reloads the document and current active share for each view, download, or share-management operation. There are no cached permission decisions. Inaccessible document IDs return `404`; an active `view` recipient attempting the download action receives `403`.
- Sharing permissions are exactly `view` and `download`. Both can use the inline view endpoint; only owners and `download` recipients can use the attachment endpoint. The frontend hides download controls for `view` grants, but the server enforces the rule independently.
- Owners and users whose current database role is `admin` may manage shares. Admin role alone does not grant document viewing or downloading. Recipients cannot add, update, or revoke grants. No document ownership mutation API exists.
- MongoDB stores one share record per document and recipient, with a unique index and an explicit `revokedAt` status. Every subsequent view, metadata, or download request checks the current database state; revoked grants are excluded from listings and access checks. No share tokens or permanent public links are issued.
- Revocation and its `document_share_revoked` hash-chain event commit in one MongoDB transaction. Exactly one event is recorded per successful revocation; repeated attempts against an already revoked grant fail and do not add another event. Revocation blocks subsequent requests but cannot recall bytes already delivered.
- Document files are private by default, are never exposed via static middleware or a public URL, and are served only through authenticated endpoints. View responses are inline; download responses use attachment disposition. Both use `nosniff` and `no-store`.
- MongoDB stores document ID, owner ID, original filename, random storage key, detected MIME type, byte size, upload timestamp, and private status. Each completed upload appends exactly one `document_upload` event to the hash-chained audit log.
- Configure `DOCUMENT_STORAGE_DIR` to a persistent private disk in production. The default local directory is ignored by Git. Protect filesystem and database backups with the same care as the uploaded documents.

Malware scanning, encryption at rest, and complete production deployment are not implemented. Continue to treat the project as under development.

## Tests and build

```powershell
npm test
npm run build
npm audit
```

The authentication, document, sharing, audit, dashboard, and Phase 8 security integration tests use a temporary MongoDB replica set. They check registration and login security, session expiration and logout, CSRF rejection, forwarded-IP spoof resistance, one event per successful security action, transactional audit failure handling, concurrent grant/revoke and audit writes, full-chain verification and tamper detection, audit API read-only behavior, live user/admin dashboard counts and role restrictions, upload validation, storage privacy, view-only download denial, immediate revocation, registered-recipient validation, ID guessing, and path traversal attempts. Browser smoke testing against a temporary MongoDB-backed API exercised registration, login, dashboard, upload, document details, share, permission changes, shared-with-me, view/download visibility, audit logs, profile, admin dashboard, and revoke confirmation. Phase 8 actual test procedures and outcomes are recorded in [SECURITY-TEST-REPORT.md](./SECURITY-TEST-REPORT.md). On 2026-12-08, `npm test` passed all 23 tests, `npm run build` passed, and `npm audit` reported 0 vulnerabilities.

## Deployment

### Deploy the API on Render

Create a **Node web service** from the repository root in Render. Use:

- Build command: `npm ci`
- Start command: `npm run start --workspace @trustvault/server`
- Health check path: `/api/health`
- Node version: 22 or newer
- A paid service plan with a persistent disk mounted at `/var/data/trustvault`

Set these Render environment variables in the dashboard (never commit their values):

| Variable | Value |
| --- | --- |
| `NODE_ENV` | `production` |
| `MONGODB_URI` | MongoDB Atlas replica-set connection string |
| `MONGODB_DB_NAME` | `TrustVault` |
| `SESSION_SECRET` | A new random secret of at least 32 bytes |
| `DOCUMENT_STORAGE_DIR` | `/var/data/trustvault` |
| `TRUSTED_PROXY_HOPS` | `1` for Render's single sanitized proxy hop |
| `CORS_ALLOWED_ORIGINS` | Optional comma-separated exact origins; the deployed Vercel origin is allowed by default. Include local origins only if intentionally needed on the production API. |

Render supplies `PORT`; do not set it manually. Make sure the MongoDB Atlas network access list permits the Render service to connect. The health check must return `200` with `database: "connected"` before configuring the frontend.

### Deploy the frontend on Vercel

Import the same repository into Vercel and keep the **project root at the repository root**. [`vercel.json`](./vercel.json) configures the workspace install/build commands, Vite output directory, and React Router SPA fallback. Add this Vercel environment variable for **Production** (and Preview only if you separately allow that exact preview origin in Render):

| Variable | Value |
| --- | --- |
| `VITE_API_URL` | `https://your-api.onrender.com` (or `https://your-api.onrender.com/api`) |

Redeploy after setting or changing the variable because Vite embeds it during the build. Do not put database credentials or session secrets in any `VITE_` variable. Production API requests use credentialed HTTPS; the backend sets `Secure; SameSite=None` cookies and allows only the configured exact frontend origin. For browsers that block third-party cookies, use custom frontend/API domains under the same registrable domain (for example, `app.example.com` and `api.example.com`) and set the exact frontend origin in `CORS_ALLOWED_ORIGINS`.

After both services deploy, verify `https://your-api.onrender.com/api/health` reports a connected database, then test registration/sign-in on the Vercel URL. Document uploads are stored only under the Render disk mount; never expose that directory through static-file serving or a public bucket.
