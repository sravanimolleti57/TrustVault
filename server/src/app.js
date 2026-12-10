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
const CORS_METHODS = ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"];
const CORS_METHOD_SET = new Set(CORS_METHODS);
const CORS_HEADERS = [
  "Authorization",
  "Content-Type",
  "X-CSRF-Token",
  "X-Requested-With",
];
const CORS_HEADER_SET = new Set(CORS_HEADERS.map((header) => header.toLowerCase()));

function normalizeAllowedOrigins(origins) {
  if (!Array.isArray(origins)) {
    throw new TypeError("Allowed CORS origins must be provided as an array");
  }

  return new Set(origins.map((origin) => {
    const value = typeof origin === "string" ? origin.trim() : origin;
    let parsed;
    try {
      parsed = new URL(value);
    } catch {
      throw new Error(`Invalid CORS origin: ${origin}`);
    }

    if (!["http:", "https:"].includes(parsed.protocol) ||
      parsed.hostname.includes("*") || parsed.pathname !== "/" ||
      parsed.search || parsed.hash || parsed.username || parsed.password) {
      throw new Error(`Invalid CORS origin: ${origin}`);
    }
    return parsed.origin;
  }));
}

function isValidOrigin(origin) {
  if (!origin || origin === "null") {
    return false;
  }

  try {
    const parsed = new URL(origin);
    return ["http:", "https:"].includes(parsed.protocol) && parsed.origin === origin;
  } catch {
    return false;
  }
}

function requestOrigin(request) {
  try {
    const origin = new URL(`${request.protocol}://${request.get("host")}`);
    return ["http:", "https:"].includes(origin.protocol) ? origin.origin : null;
  } catch {
    return null;
  }
}

function createCorsAndOriginMiddleware(allowedOrigins) {
  return (request, response, next) => {
    const origin = request.get("Origin");
    const requestUrlOrigin = requestOrigin(request);
    const trustedOrigin = isValidOrigin(origin) &&
      (origin === requestUrlOrigin || allowedOrigins.has(origin));

    if (trustedOrigin) {
      response.vary("Origin");
      response.set("Access-Control-Allow-Origin", origin);
      response.set("Access-Control-Allow-Credentials", "true");
      response.set("Access-Control-Allow-Methods", CORS_METHODS.join(", "));
      response.set("Access-Control-Allow-Headers", CORS_HEADERS.join(", "));
    }

    if (request.method === "OPTIONS" &&
      request.get("Access-Control-Request-Method")) {
      const requestedMethod = request.get("Access-Control-Request-Method").toUpperCase();
      const requestedHeaders = (request.get("Access-Control-Request-Headers") || "")
        .split(",")
        .map((header) => header.trim().toLowerCase())
        .filter(Boolean);

      if (!trustedOrigin || !CORS_METHOD_SET.has(requestedMethod) ||
        requestedHeaders.some((header) => !CORS_HEADER_SET.has(header))) {
        return response.status(403).json({ error: "Cross-origin request rejected" });
      }
      return response.status(204).end();
    }

    if (!SAFE_METHODS.has(request.method) && !trustedOrigin) {
      return response.status(403).json({ error: "Cross-origin request rejected" });
    }

    return next();
  };
}

function createSessionCookieOptions(production) {
  return {
    httpOnly: true,
    secure: production,
    sameSite: production ? "none" : "lax",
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
  trustedProxyHops,
  allowedOrigins: configuredAllowedOrigins,
}) {
  if (!client || !db || !loginLimiter || !sessionStore) {
    throw new Error("Authentication services must be configured before creating the app");
  }
  if (typeof sessionSecret !== "string" || Buffer.byteLength(sessionSecret, "utf8") < 32) {
    throw new Error("SESSION_SECRET must contain at least 32 bytes");
  }

  const app = express();
  const cookieOptions = createSessionCookieOptions(Boolean(production));
  const trustProxy = trustedProxyHops ??
    (trustedProxyAddresses.length > 0 ? trustedProxyAddresses : false);
  const defaultAllowedOrigins = [
    "https://trustvault-sage-phi.vercel.app",
    ...(production
      ? [
        "https://trust-vault-cocl.vercel.app",
        "https://trust-vault-prn7.vercel.app",
      ]
      : ["http://127.0.0.1:5173", "http://localhost:5173"]),
  ];
  const allowedOrigins = normalizeAllowedOrigins(
    [...defaultAllowedOrigins, ...(configuredAllowedOrigins ?? [])],
  );

  app.set("trust proxy", trustProxy);
  app.disable("x-powered-by");
  app.use(createCorsAndOriginMiddleware(allowedOrigins));
  app.use(helmet());
  app.use(express.json({ limit: "16kb" }));
  app.use(session({
    name: SESSION_COOKIE_NAME,
    secret: sessionSecret,
    store: sessionStore,
    resave: false,
    saveUninitialized: false,
    cookie: cookieOptions,
  }));

  app.get("/api/health", async (_request, response) => {
    try {
      await db.command({ ping: 1 });
    } catch (error) {
      console.error(
        "MongoDB health check failed.",
        error instanceof Error ? error.name : "Unknown error",
      );
      return response.status(503).json({
        status: "error",
        database: "unavailable",
      });
    }

    return response.status(200).json({
      status: "ok",
      database: "connected",
    });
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

module.exports = {
  createApp,
  createSessionCookieOptions,
  normalizeAllowedOrigins,
};
