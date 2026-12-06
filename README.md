# TrustVault

TrustVault is being developed as a private-by-authorization document-sharing application for the SnovaSys hackathon. The project is currently at its initial scaffold phase; registration, sessions, document storage, sharing, audit logging, and deployment are not implemented yet. Do not use this scaffold to store sensitive documents.

## Technology

- Frontend: React, Vite, Bootstrap
- Backend: Node.js, Express
- Planned persistence and security: MongoDB Atlas, server-side sessions, bcrypt, Multer, and server-side authorization
- Target deployment: Render web service with a persistent private disk, backed by MongoDB Atlas

## Requirements

- Node.js 22 or newer
- npm 10 or newer
- MongoDB Atlas configuration will be required when database features are added

## Install and run

```powershell
npm install
Copy-Item .env.example .env
npm run dev
```

The Vite development server is available at `http://127.0.0.1:5173` and proxies `/api` requests to the Express server at `http://127.0.0.1:3000`.

## Environment configuration

The current scaffold reads `PORT` from the root `.env` file. `.env` is ignored by Git; `.env.example` contains no credentials. Atlas connection strings, session secrets, and private storage paths must be configured through deployment environment variables when those features are implemented. Never commit real secrets.

## API

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/api/health` | Returns the API process health status. |

No account or document endpoints exist yet.

## Security architecture and current status

The scaffold enables Helmet security headers, disables Express's `X-Powered-By` header, limits JSON request bodies, and returns a generic error response. These baseline measures do not implement authentication or protect documents because no document endpoints or storage are present yet.

The planned design requires server-side sessions, password hashing, private file storage, a current database permission check for every document access, owner checks for sharing/revocation/deletion, and an append-only, transactionally serialized hash-chain audit log. Each guarantee will be documented and tested as its feature is implemented. No protection from privileged database administrators is claimed.

## Tests and build

```powershell
npm test
npm run build
```

## Deployment

Deployment is not configured yet. Render is the intended host because its web services can use persistent disks; MongoDB Atlas will provide database storage. When the deployment phase is implemented, configure a Render web service to build the client with `npm ci && npm run build` and start the server with `npm start`, mount the disk at a non-public path such as `/var/data/trustvault`, and provide the Atlas URI, session secret, and private storage path through Render environment settings. The current server does not yet serve the built client or use a private disk, so these are target instructions, not a deployable service. Never use a public object-storage bucket or expose the disk path through static-file serving. Before production use, complete the authentication, authorization, upload, audit, and deployment phases and pass their security tests.
