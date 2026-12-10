const assert = require("node:assert/strict");
const { once } = require("node:events");
const test = require("node:test");
const session = require("express-session");
const { RateLimiterMemory } = require("rate-limiter-flexible");
const {
  createApp,
  createSessionCookieOptions,
  normalizeAllowedOrigins,
} = require("../src/app");

test("health endpoint returns status and baseline security headers", async (context) => {
  let databaseAvailable = true;
  const app = createApp({
    client: {},
    db: {
      command: async () => {
        if (!databaseAvailable) {
          throw new Error("database credentials and connection details must not leak");
        }
        return { ok: 1 };
      },
    },
    loginLimiter: new RateLimiterMemory({ points: 5, duration: 900 }),
    sessionStore: new session.MemoryStore(),
    sessionSecret: "health-test-session-secret-with-more-than-32-bytes",
    production: false,
  });
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  context.after(() => new Promise((resolve, reject) => {
    server.close((error) => error ? reject(error) : resolve());
  }));

  const address = server.address();
  const response = await fetch(`http://127.0.0.1:${address.port}/api/health`);
  const body = await response.json();

  assert.equal(response.status, 200);
  assert.deepEqual(body, { status: "ok", database: "connected" });
  assert.equal(response.headers.get("x-content-type-options"), "nosniff");
  assert.equal(response.headers.get("x-powered-by"), null);

  databaseAvailable = false;
  const unavailableResponse = await fetch(`http://127.0.0.1:${address.port}/api/health`);
  assert.equal(unavailableResponse.status, 503);
  const unavailableBody = await unavailableResponse.json();
  assert.deepEqual(unavailableBody, {
    status: "error",
    database: "unavailable",
  });
  assert.equal(JSON.stringify(unavailableBody).includes("credentials"), false);
});

test("production session cookies allow cross-origin credentialed API calls securely", () => {
  assert.deepEqual(createSessionCookieOptions(true), {
    httpOnly: true,
    secure: true,
    sameSite: "none",
    path: "/",
    maxAge: 12 * 60 * 60 * 1000,
  });
});

test("configured trusted proxy hop count is applied by Express", () => {
  const app = createApp({
    client: {},
    db: {},
    loginLimiter: new RateLimiterMemory({ points: 5, duration: 900 }),
    sessionStore: new session.MemoryStore(),
    sessionSecret: "proxy-test-session-secret-with-more-than-32-bytes",
    production: true,
    trustedProxyHops: 1,
  });

  assert.equal(app.get("trust proxy"), 1);
});

test("CORS allowlist rejects wildcard origins", () => {
  assert.throws(() => normalizeAllowedOrigins(["*"]), /Invalid CORS origin/);
  assert.throws(
    () => normalizeAllowedOrigins(["https://*.vercel.app"]),
    /Invalid CORS origin/,
  );
});

test("CORS origin normalization accepts a trailing slash", () => {
  assert.deepEqual(
    normalizeAllowedOrigins(["https://trustvault-sage-phi.vercel.app/"]),
    new Set(["https://trustvault-sage-phi.vercel.app"]),
  );
});

test("configured frontend origin receives credentialed CORS and preflight support", async (context) => {
  const frontendOrigin = "http://127.0.0.1:5173";
  const app = createApp({
    client: {},
    db: {},
    loginLimiter: new RateLimiterMemory({ points: 5, duration: 900 }),
    sessionStore: new session.MemoryStore(),
    sessionSecret: "cors-test-session-secret-with-more-than-32-bytes",
    production: false,
    allowedOrigins: [frontendOrigin],
  });
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  context.after(() => new Promise((resolve, reject) => {
    server.close((error) => error ? reject(error) : resolve());
  }));
  const url = `http://127.0.0.1:${server.address().port}`;

  const preflight = await fetch(`${url}/api/auth/register`, {
    method: "OPTIONS",
    headers: {
      Origin: frontendOrigin,
      "Access-Control-Request-Method": "POST",
      "Access-Control-Request-Headers": "authorization, content-type, x-csrf-token",
    },
  });
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get("access-control-allow-origin"), frontendOrigin);
  assert.equal(preflight.headers.get("access-control-allow-credentials"), "true");
  assert.match(preflight.headers.get("access-control-allow-methods"), /\bPOST\b/);
  assert.match(preflight.headers.get("access-control-allow-methods"), /\bPUT\b/);
  assert.match(preflight.headers.get("access-control-allow-headers"), /X-CSRF-Token/i);
  assert.match(preflight.headers.get("access-control-allow-headers"), /Authorization/i);

  const unauthorized = await fetch(`${url}/api/auth/me`, {
    headers: { Origin: frontendOrigin },
  });
  assert.equal(unauthorized.status, 401);
  assert.equal(unauthorized.headers.get("access-control-allow-origin"), frontendOrigin);

  const rejectedPreflight = await fetch(`${url}/api/auth/register`, {
    method: "OPTIONS",
    headers: {
      Origin: "https://untrusted.example",
      "Access-Control-Request-Method": "POST",
      "Access-Control-Request-Headers": "content-type",
    },
  });
  assert.equal(rejectedPreflight.status, 403);

  const rejectedMutation = await fetch(`${url}/api/auth/register`, {
    method: "POST",
    headers: {
      Origin: "https://untrusted.example",
      "Content-Type": "application/json",
    },
    body: JSON.stringify({}),
  });
  assert.equal(rejectedMutation.status, 403);
  assert.deepEqual(await rejectedMutation.json(), {
    error: "Cross-origin request rejected",
  });

  const malformedJson = await fetch(`${url}/api/auth/register`, {
    method: "POST",
    headers: {
      Origin: frontendOrigin,
      "Content-Type": "application/json",
    },
    body: "{",
  });
  assert.equal(malformedJson.status, 400);
  assert.equal(malformedJson.headers.get("access-control-allow-origin"), frontendOrigin);
});

test("default CORS allows the deployed Vercel origin and local Vite origins", async (context) => {
  for (const [production, origins] of [
    [true, [
      "https://trust-vault-cocl.vercel.app",
      "https://trust-vault-prn7.vercel.app",
      "https://trustvault-sage-phi.vercel.app",
    ]],
    [false, [
      "https://trustvault-sage-phi.vercel.app",
      "http://127.0.0.1:5173",
      "http://localhost:5173",
    ]],
  ]) {
    const app = createApp({
      client: {},
      db: {},
      loginLimiter: new RateLimiterMemory({ points: 5, duration: 900 }),
      sessionStore: new session.MemoryStore(),
      sessionSecret: "default-cors-test-session-secret-with-more-than-32-bytes",
      production,
    });
    const server = app.listen(0, "127.0.0.1");
    await once(server, "listening");
    context.after(() => new Promise((resolve, reject) => {
      server.close((error) => error ? reject(error) : resolve());
    }));

    for (const origin of origins) {
      const response = await fetch(
        `http://127.0.0.1:${server.address().port}/api/auth/login`,
        {
          method: "OPTIONS",
          headers: {
            Origin: origin,
            "Access-Control-Request-Method": "POST",
            "Access-Control-Request-Headers": "authorization, content-type",
          },
        },
      );
      assert.equal(response.status, 204, `expected CORS for ${origin}`);
      assert.equal(response.headers.get("access-control-allow-origin"), origin);
      assert.equal(response.headers.get("access-control-allow-credentials"), "true");
    }
  }
});

test("the Vercel production origin stays allowed when an origin override is set", async (context) => {
  const app = createApp({
    client: {},
    db: {},
    loginLimiter: new RateLimiterMemory({ points: 5, duration: 900 }),
    sessionStore: new session.MemoryStore(),
    sessionSecret: "configured-cors-test-session-secret-with-more-than-32-bytes",
    production: true,
    allowedOrigins: ["https://another-frontend.example"],
  });
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  context.after(() => new Promise((resolve, reject) => {
    server.close((error) => error ? reject(error) : resolve());
  }));

  const frontendOrigin = "https://trustvault-sage-phi.vercel.app";
  const response = await fetch(
    `http://127.0.0.1:${server.address().port}/api/auth/login`,
    {
      method: "OPTIONS",
      headers: {
        Origin: frontendOrigin,
        "Access-Control-Request-Method": "PUT",
        "Access-Control-Request-Headers": "authorization, content-type",
      },
    },
  );
  assert.equal(response.status, 204);
  assert.equal(response.headers.get("access-control-allow-origin"), frontendOrigin);
  assert.match(response.headers.get("access-control-allow-methods"), /\bPUT\b/);
});
