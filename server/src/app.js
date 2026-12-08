const express = require("express");
const session = require("express-session");
const helmet = require("helmet");
const multer = require("multer");
const {
  DocumentUploadError,
  createDocumentRouter,
  resolveStorageDirectory,
} = require("./documents");
const { DocumentAuthorizationError } = require("./authorization/documents");
const { SESSION_COOKIE_NAME } = require("./auth/middleware");
const { createAuthRouter } = require("./auth/routes");
const {
  createAdminDashboardRouter,
  createDashboardRouter,
} = require("./dashboard/routes");
const { createAuditRouter } = require("./audit/routes");

const SESSION_MAX_AGE_MS = 12 * 60 * 60 * 1000;
const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

function requireSameOriginForMutations(request, response, next) {
  if (SAFE_METHODS.has(request.method)) {
    return next();
  }

  const origin = request.get("Origin");
  let requestOrigin;
  try {
    requestOrigin = new URL(`${request.protocol}://${request.get("host")}`).origin;
  } catch {
    return response.status(403).json({ error: "Cross-origin request rejected" });
  }

  try {
    if (!origin || origin === "null" || new URL(origin).origin !== origin ||
      origin !== requestOrigin) {
      return response.status(403).json({ error: "Cross-origin request rejected" });
    }
  } catch {
    return response.status(403).json({ error: "Cross-origin request rejected" });
  }

  return next();
}

function createSessionCookieOptions(production) {
  return {
    httpOnly: true,
    secure: production,
    sameSite: "lax",
    path: "/",
    maxAge: SESSION_MAX_AGE_MS,
  };
}

function createApp({
  client,
  db,
  loginLimiter,
  sessionStore,
  sessionSecret,
  production,
  documentStorageDirectory,
  trustedProxyAddresses = production ? ["loopback"] : [],
}) {
  if (!client || !db || !loginLimiter || !sessionStore) {
    throw new Error("Authentication services must be configured before creating the app");
  }
  if (typeof sessionSecret !== "string" || Buffer.byteLength(sessionSecret, "utf8") < 32) {
    throw new Error("SESSION_SECRET must contain at least 32 bytes");
  }

  const app = express();
  const cookieOptions = createSessionCookieOptions(Boolean(production));

  app.set(
    "trust proxy",
    trustedProxyAddresses.length > 0 ? trustedProxyAddresses : false,
  );
  app.disable("x-powered-by");
  app.use(helmet());
  app.use(express.json({ limit: "16kb" }));
  app.use(requireSameOriginForMutations);
  app.use(session({
    name: SESSION_COOKIE_NAME,
    secret: sessionSecret,
    store: sessionStore,
    resave: false,
    saveUninitialized: false,
    cookie: cookieOptions,
  }));

  app.get("/api/health", (_request, response) => {
    response.status(200).json({ status: "ok" });
  });
  app.use(
    "/api/auth",
    createAuthRouter({ client, db, loginLimiter, cookieOptions }),
  );
  app.use("/api/audit", createAuditRouter({ db, cookieOptions }));
  app.use(
    "/api/documents",
    createDocumentRouter({
      client,
      db,
      cookieOptions,
      storageDirectory: resolveStorageDirectory(documentStorageDirectory),
    }),
  );
  app.use("/api/dashboard", createDashboardRouter({ db, cookieOptions }));
  app.use(
    "/api/admin/dashboard",
    createAdminDashboardRouter({ db, cookieOptions }),
  );

  app.use((_request, response) => {
    response.status(404).json({ error: "Not found" });
  });

  app.use((error, _request, response, next) => {
    if (response.headersSent) {
      return next(error);
    }
    if (error.type === "entity.parse.failed") {
      return response.status(400).json({ error: "Invalid JSON request body" });
    }
    if (error.type === "entity.too.large") {
      return response.status(413).json({ error: "Request body is too large" });
    }
    if (error instanceof DocumentUploadError) {
      return response.status(error.status).json({ error: error.message });
    }
    if (error instanceof DocumentAuthorizationError) {
      return response.status(error.status).json({ error: error.message });
    }
    if (error instanceof multer.MulterError) {
      const status = error.code === "LIMIT_FILE_SIZE" ? 413 : 400;
      const message = status === 413
        ? "The file exceeds the 10 MB size limit."
        : "The upload request is invalid.";
      return response.status(status).json({ error: message });
    }
    console.error(error);
    return response.status(500).json({ error: "Internal server error" });
  });

  return app;
}

module.exports = { createApp, createSessionCookieOptions };
