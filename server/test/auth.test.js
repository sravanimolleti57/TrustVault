const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");
const { once } = require("node:events");
const test = require("node:test");
const bcrypt = require("bcrypt");
const { MongoStore } = require("connect-mongo");
const { MongoClient } = require("mongodb");
const { MongoMemoryReplSet } = require("mongodb-memory-server");
const { RateLimiterMongo } = require("rate-limiter-flexible");
const { createApp } = require("../src/app");
const { GENESIS_HASH } = require("../src/audit/chain");
const { initializeDatabase } = require("../src/database");
const { requireRole } = require("../src/auth/middleware");

const DB_NAME = "trustvault_auth_test";
const SESSION_SECRET = "test-session-secret-with-more-than-32-bytes";
const ACCOUNT_PASSWORD = "Correct horse battery staple 4!";

function canonicalize(value) {
  if (Array.isArray(value)) {
    return value.map(canonicalize);
  }
  if (value !== null && typeof value === "object") {
    return Object.fromEntries(
      Object.keys(value).sort().map((key) => [key, canonicalize(value[key])]),
    );
  }
  return value;
}

function calculateAuditHash(event) {
  const { hash, _id, ...payload } = event;
  return createHash("sha256")
    .update(JSON.stringify(canonicalize(payload)), "utf8")
    .digest("hex");
}

async function startServer(uri) {
  const client = new MongoClient(uri);
  let sessionStore;
  try {
    await client.connect();
    const db = client.db(DB_NAME);
    await initializeDatabase(db);

    sessionStore = MongoStore.create({
      client,
      dbName: DB_NAME,
      collectionName: "sessions",
      ttl: 12 * 60 * 60,
      autoRemove: "native",
    });
    const loginLimiter = new RateLimiterMongo({
      storeClient: client,
      dbName: DB_NAME,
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
      sessionSecret: SESSION_SECRET,
      production: true,
      allowedOrigins: ["http://127.0.0.1:5173"],
    });
    const server = await new Promise((resolve, reject) => {
      const httpServer = app.listen(0, "127.0.0.1", () => resolve(httpServer));
      httpServer.once("error", reject);
    });

    return {
      client,
      db,
      sessionStore,
      server,
      url: `http://127.0.0.1:${server.address().port}`,
    };
  } catch (error) {
    if (sessionStore) {
      await sessionStore.close();
    } else {
      await client.close();
    }
    throw error;
  }
}

async function stopServer(instance) {
  if (!instance) {
    return;
  }
  await new Promise((resolve, reject) => {
    instance.server.close((error) => error ? reject(error) : resolve());
  });
  await instance.sessionStore.close();
}

function cookieFrom(response) {
  const setCookie = response.headers.get("set-cookie");
  assert.ok(setCookie, "expected the server to set a session cookie");
  return setCookie.split(";")[0];
}

async function request(instance, path, {
  method = "GET",
  body,
  cookie,
  ip,
  headers: suppliedHeaders,
} = {}) {
  const origin = new URL(instance.url);
  origin.protocol = "https:";
  const headers = {
    "X-Forwarded-Proto": "https",
    Origin: origin.origin,
  };
  if (body !== undefined) {
    headers["Content-Type"] = "application/json";
  }
  if (cookie) {
    headers.Cookie = cookie;
  }
  if (ip) {
    headers["X-Forwarded-For"] = ip;
  }
  if (suppliedHeaders) {
    Object.assign(headers, suppliedHeaders);
  }
  return fetch(`${instance.url}${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

test("registration, login, audit, persistent sessions, logout, and login limits", async (context) => {
  const replicaSet = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  let runningServer;
  context.after(async () => {
    await stopServer(runningServer);
    await replicaSet.stop();
  });
  runningServer = await startServer(replicaSet.getUri());

  const registerResponse = await request(runningServer, "/api/auth/register", {
    method: "POST",
    headers: { Origin: "http://127.0.0.1:5173" },
    body: {
      name: "  Ada Lovelace  ",
      email: " ADA@EXAMPLE.COM ",
      password: ACCOUNT_PASSWORD,
    },
  });
  assert.equal(registerResponse.status, 201);
  const registered = await registerResponse.json();
  assert.deepEqual(registered.user, {
    id: registered.user.id,
    name: "Ada Lovelace",
    email: "ada@example.com",
    role: "user",
  });
  assert.match(registered.user.id, /^[a-f\d]{24}$/i);
  assert.equal(registerResponse.headers.get("set-cookie"), null);

  const storedUser = await runningServer.db.collection("users").findOne({
    email: "ada@example.com",
  });
  assert.notEqual(storedUser.passwordHash, ACCOUNT_PASSWORD);
  assert.equal("password" in storedUser, false);
  assert.equal(await bcrypt.compare(ACCOUNT_PASSWORD, storedUser.passwordHash), true);

  const duplicateResponse = await request(runningServer, "/api/auth/register", {
    method: "POST",
    headers: { Origin: "http://127.0.0.1:5173" },
    body: {
      name: "Another Name",
      email: " ADA@EXAMPLE.COM ",
      password: ACCOUNT_PASSWORD,
    },
  });
  assert.equal(duplicateResponse.status, 409);

  const roleInjectionResponse = await request(runningServer, "/api/auth/register", {
    method: "POST",
    body: {
      name: "Injected Role",
      email: "role@example.com",
      password: ACCOUNT_PASSWORD,
      role: "admin",
    },
  });
  assert.equal(roleInjectionResponse.status, 400);

  const identityInjectionResponse = await request(runningServer, "/api/auth/login", {
    method: "POST",
    body: {
      email: "ada@example.com",
      password: ACCOUNT_PASSWORD,
      role: "admin",
      userId: "000000000000000000000001",
    },
  });
  assert.equal(identityInjectionResponse.status, 400);

  const oversizedBcryptPasswordResponse = await request(runningServer, "/api/auth/register", {
    method: "POST",
    body: {
      name: "Long Password",
      email: "long@example.com",
      password: "é".repeat(37),
    },
  });
  assert.equal(oversizedBcryptPasswordResponse.status, 400);

  const unauthenticatedResponse = await request(runningServer, "/api/auth/me");
  assert.equal(unauthenticatedResponse.status, 401);

  const wrongLoginResponse = await request(runningServer, "/api/auth/login", {
    method: "POST",
    ip: "203.0.113.10",
    body: { email: "ada@example.com", password: "Wrong password 123!" },
  });
  assert.equal(wrongLoginResponse.status, 401);
  assert.deepEqual(await runningServer.db.collection("audit_events").find().toArray(), []);

  const firstLoginResponse = await request(runningServer, "/api/auth/login", {
    method: "POST",
    ip: "203.0.113.10",
    body: { email: "ada@example.com", password: ACCOUNT_PASSWORD },
  });
  assert.equal(firstLoginResponse.status, 200);
  const firstLogin = await firstLoginResponse.json();
  const firstCookie = cookieFrom(firstLoginResponse);
  assert.match(firstLoginResponse.headers.get("set-cookie"), /HttpOnly/i);
  assert.match(firstLoginResponse.headers.get("set-cookie"), /SameSite=None/i);
  assert.match(firstLoginResponse.headers.get("set-cookie"), /Secure/i);
  assert.equal("passwordHash" in firstLogin.user, false);

  let auditEvents = await runningServer.db.collection("audit_events")
    .find().sort({ sequence: 1 }).toArray();
  assert.equal(auditEvents.length, 1);
  assert.equal(auditEvents[0].action, "login");
  assert.equal(auditEvents[0].actorId, firstLogin.user.id);
  assert.equal(auditEvents[0].documentId, null);
  assert.deepEqual(auditEvents[0].details, { method: "password" });
  assert.equal(auditEvents[0].previousHash, GENESIS_HASH);
  assert.equal(auditEvents[0].hash, calculateAuditHash(auditEvents[0]));
  const auditJson = JSON.stringify(auditEvents[0]);
  assert.equal(auditJson.includes(ACCOUNT_PASSWORD), false);
  assert.equal(auditJson.includes(SESSION_SECRET), false);
  assert.equal(auditJson.includes(firstCookie.split("=")[1]), false);

  const firstProfileResponse = await request(runningServer, "/api/auth/me", {
    cookie: firstCookie,
  });
  assert.equal(firstProfileResponse.status, 200);
  assert.equal((await firstProfileResponse.json()).user.role, "user");

  const firstDashboardResponse = await request(runningServer, "/api/dashboard", {
    cookie: firstCookie,
  });
  assert.equal(firstDashboardResponse.status, 200);
  assert.deepEqual(await firstDashboardResponse.json(), {
    ownedDocuments: 0,
    documentsSharedWithOthers: 0,
    documentsSharedWithMe: 0,
  });

  const secondLoginResponse = await request(runningServer, "/api/auth/login", {
    method: "POST",
    cookie: firstCookie,
    ip: "203.0.113.10",
    body: { email: "ada@example.com", password: ACCOUNT_PASSWORD },
  });
  assert.equal(secondLoginResponse.status, 200);
  const secondCookie = cookieFrom(secondLoginResponse);
  assert.notEqual(secondCookie, firstCookie);
  assert.equal(
    (await request(runningServer, "/api/auth/me", { cookie: firstCookie })).status,
    401,
  );

  auditEvents = await runningServer.db.collection("audit_events")
    .find().sort({ sequence: 1 }).toArray();
  assert.equal(auditEvents.length, 2);
  assert.equal(auditEvents[1].sequence, 2);
  assert.equal(auditEvents[1].previousHash, auditEvents[0].hash);
  assert.equal(auditEvents[1].hash, calculateAuditHash(auditEvents[1]));

  const concurrentLogins = await Promise.all([
    request(runningServer, "/api/auth/login", {
      method: "POST",
      ip: "203.0.113.31",
      body: { email: "ada@example.com", password: ACCOUNT_PASSWORD },
    }),
    request(runningServer, "/api/auth/login", {
      method: "POST",
      ip: "203.0.113.32",
      body: { email: "ada@example.com", password: ACCOUNT_PASSWORD },
    }),
  ]);
  assert.deepEqual(concurrentLogins.map((response) => response.status), [200, 200]);
  auditEvents = await runningServer.db.collection("audit_events")
    .find().sort({ sequence: 1 }).toArray();
  assert.equal(auditEvents.length, 4);
  for (let index = 0; index < auditEvents.length; index += 1) {
    assert.equal(auditEvents[index].sequence, index + 1);
    assert.equal(
      auditEvents[index].previousHash,
      index === 0 ? GENESIS_HASH : auditEvents[index - 1].hash,
    );
    assert.equal(auditEvents[index].hash, calculateAuditHash(auditEvents[index]));
  }

  await runningServer.db.collection("users").updateOne(
    { email: "ada@example.com" },
    { $set: { role: "admin" } },
  );
  const promotedProfileResponse = await request(runningServer, "/api/auth/me", {
    cookie: secondCookie,
  });
  assert.equal((await promotedProfileResponse.json()).user.role, "admin");

  let forbiddenStatus;
  let forbiddenBody;
  requireRole("admin")(
    { user: { role: "user" } },
    {
      status(status) {
        forbiddenStatus = status;
        return this;
      },
      json(body) {
        forbiddenBody = body;
      },
    },
    () => assert.fail("non-admin user passed the role guard"),
  );
  assert.equal(forbiddenStatus, 403);
  assert.deepEqual(forbiddenBody, { error: "Forbidden" });

  await stopServer(runningServer);
  runningServer = await startServer(replicaSet.getUri());
  const persistedProfileResponse = await request(runningServer, "/api/auth/me", {
    cookie: secondCookie,
  });
  assert.equal(persistedProfileResponse.status, 200);
  assert.equal((await persistedProfileResponse.json()).user.role, "admin");

  const logoutResponse = await request(runningServer, "/api/auth/logout", {
    method: "POST",
    cookie: secondCookie,
  });
  assert.equal(logoutResponse.status, 204);
  assert.equal(
    (await request(runningServer, "/api/auth/me", { cookie: secondCookie })).status,
    401,
  );

  for (let attempt = 0; attempt < 5; attempt += 1) {
    const response = await request(runningServer, "/api/auth/login", {
      method: "POST",
      ip: "203.0.113.200",
      body: { email: "missing@example.com", password: ACCOUNT_PASSWORD },
    });
    assert.equal(response.status, 401);
  }
  const limitedResponse = await request(runningServer, "/api/auth/login", {
    method: "POST",
    ip: "203.0.113.200",
    body: { email: "missing@example.com", password: ACCOUNT_PASSWORD },
  });
  assert.equal(limitedResponse.status, 429);
  assert.ok(Number(limitedResponse.headers.get("retry-after")) > 0);
});
