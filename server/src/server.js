const path = require("node:path");
require("dotenv").config({ path: path.resolve(__dirname, "../../.env") });

const { MongoStore } = require("connect-mongo");
const { MongoClient } = require("mongodb");
const { RateLimiterMongo } = require("rate-limiter-flexible");
const { createApp } = require("./app");
const { initializeDatabase } = require("./database");

async function start() {
  const mongoUri = process.env.MONGODB_URI;
  const dbName = process.env.MONGODB_DB_NAME;
  const sessionSecret = process.env.SESSION_SECRET;
  const port = Number(process.env.PORT) || 3000;
  const production = process.env.NODE_ENV === "production";
  const trustedProxyAddresses = (
    process.env.TRUSTED_PROXY_ADDRESSES || (production ? "loopback" : "")
  ).split(",").map((address) => address.trim()).filter(Boolean);
  const proxyHopsSetting = process.env.TRUSTED_PROXY_HOPS?.trim();
  const trustedProxyHops = proxyHopsSetting
    ? Number(proxyHopsSetting)
    : undefined;
  const allowedOrigins = process.env.CORS_ALLOWED_ORIGINS
    ?.split(",").map((origin) => origin.trim()).filter(Boolean);

  if (!mongoUri || !dbName) {
    throw new Error("MONGODB_URI and MONGODB_DB_NAME must be configured");
  }
  if (typeof sessionSecret !== "string" || Buffer.byteLength(sessionSecret, "utf8") < 32) {
    throw new Error("SESSION_SECRET must contain at least 32 bytes");
  }
  if (trustedProxyHops !== undefined &&
    (!Number.isSafeInteger(trustedProxyHops) || trustedProxyHops < 0)) {
    throw new Error("TRUSTED_PROXY_HOPS must be a non-negative integer");
  }

  const client = new MongoClient(mongoUri);
  let sessionStore;
  try {
    await client.connect();
    const db = client.db(dbName);
    await initializeDatabase(db);

    sessionStore = MongoStore.create({
      client,
      dbName,
      collectionName: "sessions",
      ttl: 12 * 60 * 60,
      autoRemove: "native",
    });
    const loginLimiter = new RateLimiterMongo({
      storeClient: client,
      dbName,
      tableName: "login_rate_limits",
      keyPrefix: "login",
      points: 5,
      duration: 15 * 60,
      disableIndexesCreation: true,
    });
    await loginLimiter.createIndexes();

    const app = createApp({
      client,
      db,
      loginLimiter,
      sessionStore,
      sessionSecret,
      production,
      trustedProxyAddresses,
      trustedProxyHops,
      allowedOrigins,
      documentStorageDirectory: process.env.DOCUMENT_STORAGE_DIR,
    });
    const server = await new Promise((resolve, reject) => {
      const httpServer = app.listen(port, () => resolve(httpServer));
      httpServer.once("error", reject);
    });

    console.log(`TrustVault API listening on port ${port}`);
    return { client, server, sessionStore };
  } catch (error) {
    try {
      if (sessionStore) {
        await sessionStore.close();
      } else {
        await client.close();
      }
    } catch (cleanupError) {
      console.error("Failed to close MongoDB after startup failed.", cleanupError);
    }
    throw error;
  }
}

start().then(({ server, sessionStore }) => {
  let shuttingDown = false;
  const shutdown = () => {
    if (shuttingDown) {
      return;
    }
    shuttingDown = true;
    server.close(async (error) => {
      if (error) {
        console.error("Failed to close the HTTP server cleanly.", error);
        process.exitCode = 1;
      }
      try {
        await sessionStore.close();
      } catch (closeError) {
        console.error("Failed to close the MongoDB session store.", closeError);
        process.exitCode = 1;
      }
    });
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}).catch((error) => {
  console.error("TrustVault startup failed.", error);
  process.exitCode = 1;
});
