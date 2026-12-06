const assert = require("node:assert/strict");
const { once } = require("node:events");
const test = require("node:test");
const session = require("express-session");
const { RateLimiterMemory } = require("rate-limiter-flexible");
const { createApp, createSessionCookieOptions } = require("../src/app");

test("health endpoint returns status and baseline security headers", async (context) => {
  const app = createApp({
    client: {},
    db: {},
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
  assert.deepEqual(body, { status: "ok" });
  assert.equal(response.headers.get("x-content-type-options"), "nosniff");
  assert.equal(response.headers.get("x-powered-by"), null);
});

test("production session cookies use Secure, HttpOnly, and SameSite=Lax", () => {
  assert.deepEqual(createSessionCookieOptions(true), {
    httpOnly: true,
    secure: true,
    sameSite: "lax",
    path: "/",
    maxAge: 12 * 60 * 60 * 1000,
  });
});
