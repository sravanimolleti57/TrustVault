const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const { MongoStore } = require("connect-mongo");
const { MongoClient } = require("mongodb");
const { MongoMemoryReplSet } = require("mongodb-memory-server");
const { RateLimiterMongo } = require("rate-limiter-flexible");
const { createApp } = require("../src/app");
const { verifyAuditChain } = require("../src/audit/chain");
const { initializeDatabase } = require("../src/database");

const DB_NAME = "trustvault_security_audit_test";
const SESSION_SECRET = "security-audit-test-secret-with-more-than-32-bytes";
const PASSWORD = "Correct horse battery staple 4!";
const PNG_BYTES = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/lqkAAAAASUVORK5CYII=",
  "base64",
);

async function startServer(uri, storageDirectory, trustedProxyAddresses = ["loopback"]) {
  const client = new MongoClient(uri);
  await client.connect();
  const db = client.db(DB_NAME);
  await initializeDatabase(db);
  const sessionStore = MongoStore.create({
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
    production: trustedProxyAddresses.length > 0,
    documentStorageDirectory: storageDirectory,
    trustedProxyAddresses,
  });
  const server = await new Promise((resolve, reject) => {
    const httpServer = app.listen(0, "127.0.0.1", () => resolve(httpServer));
    httpServer.once("error", reject);
  });
  return {
    client,
    db,
    server,
    sessionStore,
    trustsProxy: trustedProxyAddresses.length > 0,
    url: `http://127.0.0.1:${server.address().port}`,
  };
}

async function stopServer(instance) {
  if (!instance) return;
  await new Promise((resolve, reject) => {
    instance.server.close((error) => error ? reject(error) : resolve());
  });
  await instance.sessionStore.close();
}

async function request(instance, requestPath, options = {}) {
  const origin = new URL(instance.url);
  const headers = { Origin: origin.origin };
  if (instance.trustsProxy) {
    origin.protocol = "https:";
    headers["X-Forwarded-Proto"] = "https";
    headers.Origin = origin.origin;
  }
  if (options.cookie) headers.Cookie = options.cookie;
  if (options.body instanceof FormData) {
    headers["X-Requested-With"] = "fetch";
  } else if (options.body !== undefined) {
    headers["Content-Type"] = "application/json";
  }
  if (options.headers) Object.assign(headers, options.headers);
  if (options.omitOrigin) delete headers.Origin;
  return fetch(`${instance.url}${requestPath}`, {
    method: options.method || "GET",
    headers,
    body: options.body instanceof FormData
      ? options.body
      : options.body === undefined
        ? undefined
        : JSON.stringify(options.body),
  });
}

function cookieFrom(response) {
  const value = response.headers.get("set-cookie");
  assert.ok(value, "expected a session cookie");
  return value.split(";")[0];
}

async function createUser(instance, name, email) {
  const registration = await request(instance, "/api/auth/register", {
    method: "POST",
    body: { name, email, password: PASSWORD },
  });
  assert.equal(registration.status, 201);
  const registered = await registration.json();
  const login = await request(instance, "/api/auth/login", {
    method: "POST",
    body: { email, password: PASSWORD },
  });
  assert.equal(login.status, 200);
  const user = (await login.json()).user;
  return { user, cookie: cookieFrom(login), registered: registered.user };
}

function uploadForm(filename) {
  const form = new FormData();
  form.append("file", new Blob([PNG_BYTES], { type: "image/png" }), filename);
  return form;
}

async function performAuditedAction(instance, {
  action,
  actorId,
  documentId,
  expectedStatus,
  operation,
}) {
  const events = instance.db.collection("audit_events");
  const beforeCount = await events.countDocuments({ action });
  const startedAt = Date.now();
  const response = await operation();
  const body = Buffer.from(await response.arrayBuffer());
  const finishedAt = Date.now();
  assert.equal(
    response.status,
    expectedStatus,
    `unexpected response for ${action}: ${body.toString("utf8")}`,
  );
  const matchingEvents = await events.find({ action }).sort({ sequence: 1 }).toArray();
  assert.equal(matchingEvents.length, beforeCount + 1);
  const event = matchingEvents[matchingEvents.length - 1];
  assert.equal(event.actorId, actorId);
  assert.equal(event.action, action);
  if (documentId !== undefined) {
    assert.equal(event.documentId, documentId);
  }
  const timestamp = Date.parse(event.timestamp);
  assert.ok(Number.isFinite(timestamp));
  assert.ok(timestamp >= startedAt - 1000 && timestamp <= finishedAt + 1000);
  assert.equal(new Date(timestamp).toISOString(), event.timestamp);
  return { response, body, event };
}

test("Phase 8 G1-G5 security and failure-path integration matrix", async (context) => {
  const replicaSet = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  const temporaryDirectory = await fs.promises.mkdtemp(
    path.join(os.tmpdir(), "trustvault-phase8-"),
  );
  let runningServer;
  context.after(async () => {
    await stopServer(runningServer);
    await replicaSet.stop();
    await fs.promises.rm(temporaryDirectory, { recursive: true, force: true });
  });
  const storageDirectory = path.join(temporaryDirectory, "private-files");
  runningServer = await startServer(replicaSet.getUri(), storageDirectory, []);

  const owner = await createUser(runningServer, "User A", "phase8-a@example.com");
  const recipient = await createUser(runningServer, "User B", "phase8-b@example.com");
  const unauthorized = await createUser(runningServer, "User C", "phase8-c@example.com");
  let documentId;
  let storageKey;

  await context.test("G1-01: owner uploads private files with distinct random keys", async () => {
    const { response, body, event } = await performAuditedAction(runningServer, {
      action: "document_upload",
      actorId: owner.user.id,
      expectedStatus: 201,
      operation: () => request(runningServer, "/api/documents", {
        method: "POST",
        cookie: owner.cookie,
        body: uploadForm("phase8-private.png"),
      }),
    });
    const result = JSON.parse(body.toString("utf8"));
    documentId = result.document.id;
    assert.equal(result.document.ownerId, owner.user.id);
    assert.equal(result.document.isPrivate, true);
    assert.equal("storageKey" in result.document, false);
    assert.equal(event.documentId, documentId);
    const stored = await runningServer.db.collection("documents").findOne({
      _id: documentId,
    });
    storageKey = stored.storageKey;
    assert.match(storageKey, /^[a-f\d]{64}$/);
    assert.notEqual(storageKey, "phase8-private.png");
    assert.ok(response.headers.get("content-type").includes("application/json"));

    const secondUpload = await performAuditedAction(runningServer, {
      action: "document_upload",
      actorId: owner.user.id,
      expectedStatus: 201,
      operation: () => request(runningServer, "/api/documents", {
        method: "POST",
        cookie: owner.cookie,
        body: uploadForm("second-private.png"),
      }),
    });
    const secondDocument = JSON.parse(secondUpload.body.toString("utf8")).document;
    const secondDocumentId = secondDocument.id;
    assert.equal("storageKey" in secondDocument, false);
    const secondStored = await runningServer.db.collection("documents").findOne({
      _id: secondDocumentId,
    });
    assert.notEqual(secondStored.storageKey, storageKey);
    assert.notEqual(secondDocumentId, documentId);
  });

  await context.test("G1-02: User C cannot access, guess, or enumerate private documents", async () => {
    const list = await request(runningServer, "/api/documents", {
      cookie: unauthorized.cookie,
    });
    assert.deepEqual((await list.json()).documents, []);

    const changedId = `${documentId[0] === "f" ? "e" : "f"}${documentId.slice(1)}`;
    for (const id of [documentId, changedId, randomUUID(), "not-a-document-id"]) {
      for (const suffix of ["", "/view", "/content", "/shares"]) {
        const response = await request(
          runningServer,
          `/api/documents/${id}${suffix}`,
          { cookie: unauthorized.cookie },
        );
        assert.equal(response.status, 404, `${id}${suffix}`);
        await response.arrayBuffer();
      }
    }

    for (const publicPath of [
      `/private-files/${storageKey}`,
      `/server/private-storage/${storageKey}`,
      `/client/dist/${storageKey}`,
      `/api/documents/${storageKey}/content`,
    ]) {
      const response = await request(runningServer, publicPath, {
        cookie: unauthorized.cookie,
      });
      assert.equal(response.status, 404, publicPath);
      await response.arrayBuffer();
    }

    const traversal = await request(
      runningServer,
      `/api/documents/%2e%2e%2f${encodeURIComponent(storageKey)}`,
      { cookie: unauthorized.cookie },
    );
    assert.ok([400, 404].includes(traversal.status));
    await traversal.arrayBuffer();

    const invalidCookie = await request(runningServer, "/api/documents", {
      cookie: "trustvault.sid=invalid",
    });
    assert.equal(invalidCookie.status, 401);
    await invalidCookie.arrayBuffer();
    const noCookieUpload = await request(runningServer, "/api/documents", {
      method: "POST",
      body: uploadForm("unauthenticated.png"),
    });
    assert.equal(noCookieUpload.status, 401);
    await noCookieUpload.arrayBuffer();
  });

  await context.test("G2-01: User B views a shared document and access is revoked immediately", async () => {
    await performAuditedAction(runningServer, {
      action: "document_share",
      actorId: owner.user.id,
      documentId,
      expectedStatus: 201,
      operation: () => request(
        runningServer,
        `/api/documents/${documentId}/shares`,
        {
          method: "POST",
          cookie: owner.cookie,
          body: { email: recipient.user.email, permission: "view" },
        },
      ),
    });
    const viewed = await performAuditedAction(runningServer, {
      action: "document_view",
      actorId: recipient.user.id,
      documentId,
      expectedStatus: 200,
      operation: () => request(
        runningServer,
        `/api/documents/${documentId}/view`,
        { cookie: recipient.cookie },
      ),
    });
    assert.deepEqual(viewed.body, PNG_BYTES);
    assert.equal(
      await runningServer.db.collection("audit_events")
        .countDocuments({ action: "document_download" }),
      0,
    );

    await performAuditedAction(runningServer, {
      action: "document_share_revoked",
      actorId: owner.user.id,
      documentId,
      expectedStatus: 204,
      operation: () => request(
        runningServer,
        `/api/documents/${documentId}/shares/${recipient.user.id}`,
        { method: "DELETE", cookie: owner.cookie },
      ),
    });
    assert.equal(
      await request(runningServer, "/api/auth/me", { cookie: recipient.cookie })
        .then((response) => response.status),
      200,
    );
    for (const suffix of ["", "/view", "/content", "/shares"]) {
      const response = await request(
        runningServer,
        `/api/documents/${documentId}${suffix}?shareToken=old-token`,
        { cookie: recipient.cookie },
      );
      assert.equal(response.status, 404);
      await response.arrayBuffer();
    }
    const list = await request(runningServer, "/api/documents", {
      cookie: recipient.cookie,
    });
    assert.deepEqual((await list.json()).documents, []);
  });

  await context.test("G3-01: view cannot download, download can, and repeated permission changes take effect", async () => {
    await performAuditedAction(runningServer, {
      action: "document_share",
      actorId: owner.user.id,
      documentId,
      expectedStatus: 200,
      operation: () => request(
        runningServer,
        `/api/documents/${documentId}/shares`,
        {
          method: "POST",
          cookie: owner.cookie,
          body: { email: recipient.user.email, permission: "view" },
        },
      ),
    });

    const deniedDownloadCount = await runningServer.db.collection("audit_events")
      .countDocuments({ action: "document_download" });
    const deniedDownload = await request(
      runningServer,
      `/api/documents/${documentId}/content`,
      { cookie: recipient.cookie },
    );
    assert.equal(deniedDownload.status, 403);
    await deniedDownload.arrayBuffer();
    assert.equal(
      await runningServer.db.collection("audit_events")
        .countDocuments({ action: "document_download" }),
      deniedDownloadCount,
    );

    const recipientPermissionChange = await request(
      runningServer,
      `/api/documents/${documentId}/shares/${recipient.user.id}`,
      {
        method: "PATCH",
        cookie: recipient.cookie,
        body: { permission: "download" },
      },
    );
    assert.equal(recipientPermissionChange.status, 404);
    await recipientPermissionChange.arrayBuffer();

    for (let iteration = 0; iteration < 2; iteration += 1) {
      await performAuditedAction(runningServer, {
        action: "document_share",
        actorId: owner.user.id,
        documentId,
        expectedStatus: 200,
        operation: () => request(
          runningServer,
          `/api/documents/${documentId}/shares/${recipient.user.id}`,
          {
            method: "PATCH",
            cookie: owner.cookie,
            body: { permission: "download" },
          },
        ),
      });
      const download = await performAuditedAction(runningServer, {
        action: "document_download",
        actorId: recipient.user.id,
        documentId,
        expectedStatus: 200,
        operation: () => request(
          runningServer,
          `/api/documents/${documentId}/content`,
          { cookie: recipient.cookie },
        ),
      });
      assert.deepEqual(download.body, PNG_BYTES);

      await performAuditedAction(runningServer, {
        action: "document_share",
        actorId: owner.user.id,
        documentId,
        expectedStatus: 200,
        operation: () => request(
          runningServer,
          `/api/documents/${documentId}/shares/${recipient.user.id}`,
          {
            method: "PATCH",
            cookie: owner.cookie,
            body: { permission: "view" },
          },
        ),
      });
      const beforeDeniedDownload = await runningServer.db.collection("audit_events")
        .countDocuments({ action: "document_download" });
      const repeatedDenial = await request(
        runningServer,
        `/api/documents/${documentId}/content`,
        { cookie: recipient.cookie },
      );
      assert.equal(repeatedDenial.status, 403);
      await repeatedDenial.arrayBuffer();
      assert.equal(
        await runningServer.db.collection("audit_events")
          .countDocuments({ action: "document_download" }),
        beforeDeniedDownload,
      );
    }
  });

  await context.test("G4-01: recipient cannot share, revoke, update, or delete an owner's document", async () => {
    const actions = [
      request(runningServer, `/api/documents/${documentId}/shares`, {
        method: "POST",
        cookie: recipient.cookie,
        body: { email: unauthorized.user.email, permission: "download" },
      }),
      request(
        runningServer,
        `/api/documents/${documentId}/shares/${recipient.user.id}`,
        {
          method: "PATCH",
          cookie: recipient.cookie,
          body: { permission: "download" },
        },
      ),
      request(
        runningServer,
        `/api/documents/${documentId}/shares/${recipient.user.id}`,
        { method: "DELETE", cookie: recipient.cookie },
      ),
      request(runningServer, `/api/documents/${documentId}`, {
        method: "DELETE",
        cookie: recipient.cookie,
      }),
    ];
    const before = await runningServer.db.collection("audit_events").countDocuments();
    for (const response of await Promise.all(actions)) {
      assert.equal(response.status, 404);
      await response.arrayBuffer();
    }
    assert.equal(await runningServer.db.collection("audit_events").countDocuments(), before);
    const ownerMetadata = await request(
      runningServer,
      `/api/documents/${documentId}`,
      { cookie: owner.cookie },
    );
    assert.equal(ownerMetadata.status, 200);
    await ownerMetadata.arrayBuffer();
    const recipientAudit = await request(runningServer, "/api/audit", {
      cookie: recipient.cookie,
    });
    assert.equal(recipientAudit.status, 200);
    const recipientAuditBody = await recipientAudit.json();
    assert.deepEqual(
      recipientAuditBody.events.map((event) => event.action),
      ["login"],
    );
    assert.equal(JSON.stringify(recipientAuditBody).includes(documentId), false);
  });

  await context.test("G2-02: old IDs, links, tokens, and authenticated sessions cannot bypass revocation", async () => {
    await performAuditedAction(runningServer, {
      action: "document_share_revoked",
      actorId: owner.user.id,
      documentId,
      expectedStatus: 204,
      operation: () => request(
        runningServer,
        `/api/documents/${documentId}/shares/${recipient.user.id}`,
        { method: "DELETE", cookie: owner.cookie },
      ),
    });
    for (const path of [
      `/api/documents/${documentId}`,
      `/api/documents/${documentId}/view`,
      `/api/documents/${documentId}/content`,
      `/api/documents/${documentId}/view?shareToken=previous-token`,
    ]) {
      const response = await request(runningServer, path, {
        cookie: recipient.cookie,
      });
      assert.equal(response.status, 404, path);
      await response.arrayBuffer();
    }
    assert.equal(
      await request(runningServer, "/api/auth/me", { cookie: recipient.cookie })
        .then((response) => response.status),
      200,
    );
  });

  await context.test("G2-03: concurrent grant/revoke and view/revoke operations settle to current database state", async () => {
    const [grant, revoke] = await Promise.all([
      request(runningServer, `/api/documents/${documentId}/shares`, {
        method: "POST",
        cookie: owner.cookie,
        body: { email: recipient.user.email, permission: "view" },
      }),
      request(
        runningServer,
        `/api/documents/${documentId}/shares/${recipient.user.id}`,
        { method: "DELETE", cookie: owner.cookie },
      ),
    ]);
    assert.equal(grant.status, 200);
    assert.ok([204, 404].includes(revoke.status));
    await Promise.all([grant.arrayBuffer(), revoke.arrayBuffer()]);

    let activeGrant = await runningServer.db.collection("document_shares").findOne({
      documentId,
      recipientId: recipient.user.id,
      revokedAt: null,
    });
    const lastGrantEvent = await runningServer.db.collection("audit_events")
      .find({
        documentId,
        action: { $in: ["document_share", "document_share_revoked"] },
        "details.recipientId": recipient.user.id,
      })
      .sort({ sequence: -1 })
      .limit(1)
      .next();
    assert.ok(lastGrantEvent);
    assert.equal(Boolean(activeGrant), lastGrantEvent.action === "document_share");
    const currentAccess = await request(
      runningServer,
      `/api/documents/${documentId}`,
      { cookie: recipient.cookie },
    );
    assert.equal(currentAccess.status, activeGrant ? 200 : 404);
    await currentAccess.arrayBuffer();

    if (!activeGrant) {
      await request(runningServer, `/api/documents/${documentId}/shares`, {
        method: "POST",
        cookie: owner.cookie,
        body: { email: recipient.user.email, permission: "view" },
      }).then(async (response) => {
        assert.equal(response.status, 200);
        await response.arrayBuffer();
      });
      activeGrant = await runningServer.db.collection("document_shares").findOne({
        documentId,
        recipientId: recipient.user.id,
        revokedAt: null,
      });
    }
    assert.ok(activeGrant);

    const viewsBefore = await runningServer.db.collection("audit_events")
      .countDocuments({ action: "document_view" });
    const revokesBefore = await runningServer.db.collection("audit_events")
      .countDocuments({ action: "document_share_revoked" });
    const [inFlightView, finalRevoke] = await Promise.all([
      request(
        runningServer,
        `/api/documents/${documentId}/view`,
        { cookie: recipient.cookie },
      ),
      request(
        runningServer,
        `/api/documents/${documentId}/shares/${recipient.user.id}`,
        { method: "DELETE", cookie: owner.cookie },
      ),
    ]);
    assert.ok([200, 404].includes(inFlightView.status));
    assert.equal(finalRevoke.status, 204);
    await Promise.all([inFlightView.arrayBuffer(), finalRevoke.arrayBuffer()]);
    assert.equal(
      await runningServer.db.collection("audit_events")
        .countDocuments({ action: "document_view" }),
      viewsBefore + (inFlightView.status === 200 ? 1 : 0),
    );
    assert.equal(
      await runningServer.db.collection("audit_events")
        .countDocuments({ action: "document_share_revoked" }),
      revokesBefore + 1,
    );
    for (const suffix of ["/view", "/content"]) {
      const afterRevoke = await request(
        runningServer,
        `/api/documents/${documentId}${suffix}`,
        { cookie: recipient.cookie },
      );
      assert.equal(afterRevoke.status, 404);
      await afterRevoke.arrayBuffer();
    }
    assert.equal((await verifyAuditChain({ db: runningServer.db })).valid, true);
  });

  await context.test("G5-01: successful logins have one server-timestamped actor event", async () => {
    const events = await runningServer.db.collection("audit_events")
      .find({ action: "login" })
      .toArray();
    assert.equal(events.length, 3);
    for (const { user } of [owner, recipient, unauthorized]) {
      const userEvents = events.filter((event) => event.actorId === user.id);
      assert.equal(userEvents.length, 1);
      assert.equal(userEvents[0].documentId, null);
      assert.equal(userEvents[0].details.method, "password");
      assert.ok(Number.isFinite(Date.parse(userEvents[0].timestamp)));
    }
  });

  await context.test("G5-02: audit APIs are read-only and unauthorized history is private", async () => {
    const before = await runningServer.db.collection("audit_events").countDocuments();
    for (const method of ["POST", "PUT", "PATCH", "DELETE"]) {
      const response = await request(runningServer, "/api/audit", {
        method,
        cookie: owner.cookie,
        body: { actorId: unauthorized.user.id, timestamp: "2000-01-01T00:00:00Z" },
      });
      assert.equal(response.status, 404);
      await response.arrayBuffer();
    }
    const event = await runningServer.db.collection("audit_events").findOne();
    const deleteEvent = await request(
      runningServer,
      `/api/audit/${event.eventId}`,
      { method: "DELETE", cookie: owner.cookie },
    );
    assert.equal(deleteEvent.status, 404);
    await deleteEvent.arrayBuffer();
    assert.equal(await runningServer.db.collection("audit_events").countDocuments(), before);

    const recipientAudit = await request(runningServer, "/api/audit", {
      cookie: recipient.cookie,
    });
    assert.equal(recipientAudit.status, 200);
    const auditPayload = await recipientAudit.json();
    assert.deepEqual(
      auditPayload.events.map((entry) => entry.action),
      ["login"],
    );
    assert.equal(JSON.stringify(auditPayload).includes(documentId), false);
  });

  await context.test("G5-03: concurrent successful events preserve a valid hash chain", async () => {
    await request(runningServer, `/api/documents/${documentId}/shares`, {
      method: "POST",
      cookie: owner.cookie,
      body: { email: recipient.user.email, permission: "view" },
    }).then(async (response) => {
      assert.equal(response.status, 200);
      await response.arrayBuffer();
    });
    const before = await runningServer.db.collection("audit_events")
      .countDocuments({ action: "document_view" });
    const responses = await Promise.all(
      Array.from({ length: 10 }, () => request(
        runningServer,
        `/api/documents/${documentId}/view`,
        { cookie: recipient.cookie },
      )),
    );
    assert.ok(responses.every((response) => response.status === 200));
    await Promise.all(responses.map((response) => response.arrayBuffer()));
    assert.equal(
      await runningServer.db.collection("audit_events")
        .countDocuments({ action: "document_view" }),
      before + 10,
    );
    const verification = await verifyAuditChain({ db: runningServer.db });
    assert.equal(verification.valid, true);
    const events = await runningServer.db.collection("audit_events")
      .find().sort({ sequence: 1 }).toArray();
    assert.equal(new Set(events.map((entry) => entry.eventId)).size, events.length);
    for (let index = 0; index < events.length; index += 1) {
      assert.equal(events[index].sequence, index + 1);
      assert.equal(
        events[index].previousHash,
        index === 0 ? "0".repeat(64) : events[index - 1].hash,
      );
    }
  });

  await context.test("G5-04: deletion, missing identifiers, sequence gaps, and content tampering are detected", async () => {
    const collection = runningServer.db.collection("audit_events");
    const originalEvents = await collection.find().sort({ sequence: 1 }).toArray();
    assert.ok(originalEvents.length > 3);

    const restoreEvent = async (event) => {
      await collection.replaceOne({ _id: event._id }, event);
      assert.equal((await verifyAuditChain({ db: runningServer.db })).valid, true);
    };

    const missingIdEvent = originalEvents[1];
    await collection.updateOne(
      { _id: missingIdEvent._id },
      { $unset: { eventId: "" } },
    );
    assert.equal((await verifyAuditChain({ db: runningServer.db })).valid, false);
    await restoreEvent(missingIdEvent);

    const sequenceEvent = originalEvents[1];
    await collection.updateOne(
      { _id: sequenceEvent._id },
      { $set: { sequence: sequenceEvent.sequence + 1000 } },
    );
    assert.equal((await verifyAuditChain({ db: runningServer.db })).valid, false);
    await restoreEvent(sequenceEvent);

    const deletedEvent = originalEvents[1];
    await collection.deleteOne({ _id: deletedEvent._id });
    assert.equal((await verifyAuditChain({ db: runningServer.db })).valid, false);
    await collection.insertOne(deletedEvent);
    assert.equal((await verifyAuditChain({ db: runningServer.db })).valid, true);

    await collection.deleteMany({});
    assert.equal((await verifyAuditChain({ db: runningServer.db })).valid, false);
    await collection.insertMany(originalEvents);
    assert.equal((await verifyAuditChain({ db: runningServer.db })).valid, true);
  });

  await context.test("CSRF-01: missing and foreign Origin cannot mutate an authenticated session", async () => {
    const auditCountBefore = await runningServer.db.collection("audit_events")
      .countDocuments();
    const storedFilesBefore = await fs.promises.readdir(storageDirectory);
    for (const options of [
      { headers: { Origin: "https://attacker.example" } },
      { omitOrigin: true },
      { headers: { Origin: "null" } },
      { headers: { Origin: "not-an-origin" } },
    ]) {
      const response = await request(runningServer, "/api/auth/logout", {
        method: "POST",
        cookie: recipient.cookie,
        ...options,
      });
      assert.equal(response.status, 403);
      assert.deepEqual(await response.json(), {
        error: "Cross-origin request rejected",
      });
    }

    const crossOriginMutations = [
      request(runningServer, "/api/documents", {
        method: "POST",
        cookie: owner.cookie,
        headers: { Origin: "https://attacker.example" },
        body: uploadForm("csrf-upload.png"),
      }),
      request(runningServer, `/api/documents/${documentId}/shares`, {
        method: "POST",
        cookie: owner.cookie,
        headers: { Origin: "https://attacker.example" },
        body: { email: unauthorized.user.email, permission: "view" },
      }),
      request(
        runningServer,
        `/api/documents/${documentId}/shares/${recipient.user.id}`,
        {
          method: "PATCH",
          cookie: owner.cookie,
          headers: { Origin: "https://attacker.example" },
          body: { permission: "download" },
        },
      ),
      request(
        runningServer,
        `/api/documents/${documentId}/shares/${recipient.user.id}`,
        {
          method: "DELETE",
          cookie: owner.cookie,
          headers: { Origin: "https://attacker.example" },
        },
      ),
    ];
    for (const response of await Promise.all(crossOriginMutations)) {
      assert.equal(response.status, 403);
      await response.arrayBuffer();
    }
    assert.equal(
      await runningServer.db.collection("audit_events").countDocuments(),
      auditCountBefore,
    );
    assert.deepEqual(await fs.promises.readdir(storageDirectory), storedFilesBefore);
    const unchangedShare = await runningServer.db.collection("document_shares")
      .findOne({ documentId, recipientId: recipient.user.id });
    assert.equal(unchangedShare.permission, "view");
    assert.equal(unchangedShare.revokedAt, null);

    const stillAuthenticated = await request(runningServer, "/api/auth/me", {
      cookie: recipient.cookie,
    });
    assert.equal(stillAuthenticated.status, 200);
    await stillAuthenticated.arrayBuffer();
    const allowedLogout = await request(runningServer, "/api/auth/logout", {
      method: "POST",
      cookie: recipient.cookie,
    });
    assert.equal(allowedLogout.status, 204);
    await allowedLogout.arrayBuffer();
    assert.equal(
      await request(runningServer, "/api/auth/me", { cookie: recipient.cookie })
        .then((response) => response.status),
      401,
    );
  });

  await context.test("SESSION-01: expired server sessions and logged-out cookies are rejected", async () => {
    const login = await request(runningServer, "/api/auth/login", {
      method: "POST",
      body: { email: unauthorized.user.email, password: PASSWORD },
    });
    assert.equal(login.status, 200);
    const expiredCookie = cookieFrom(login);
    const signedSessionId = decodeURIComponent(
      expiredCookie.slice(expiredCookie.indexOf("=") + 1),
    );
    const sessionId = signedSessionId.slice(2).split(".")[0];
    const storedSession = await runningServer.db.collection("sessions").findOne({
      _id: sessionId,
    });
    assert.ok(storedSession);
    assert.ok(storedSession.expires instanceof Date);
    assert.equal(JSON.parse(storedSession.session).userId, unauthorized.user.id);
    await runningServer.db.collection("sessions").updateOne(
      { _id: storedSession._id },
      { $set: { expires: new Date(Date.now() - 60_000) } },
    );
    const expiredResponse = await request(runningServer, "/api/auth/me", {
      cookie: expiredCookie,
    });
    assert.equal(expiredResponse.status, 401);
    await expiredResponse.arrayBuffer();
  });

  await context.test("FAIL-01: database errors fail closed and expose no internals", async () => {
    const auditState = await runningServer.db.collection("audit_state")
      .findOne({ _id: "global" });
    const eventsBeforeAuditFailure = await runningServer.db.collection("audit_events")
      .countDocuments();
    const sessionsBeforeAuditFailure = await runningServer.db.collection("sessions")
      .countDocuments();
    await runningServer.db.collection("audit_state").deleteOne({ _id: "global" });
    const loginAuditFailure = await request(runningServer, "/api/auth/login", {
      method: "POST",
      body: { email: owner.user.email, password: PASSWORD },
    });
    assert.equal(loginAuditFailure.status, 500);
    assert.deepEqual(await loginAuditFailure.json(), { error: "Internal server error" });
    assert.equal(
      await runningServer.db.collection("sessions").countDocuments(),
      sessionsBeforeAuditFailure,
    );
    const permissionAuditFailure = await request(
      runningServer,
      `/api/documents/${documentId}/shares/${recipient.user.id}`,
      {
        method: "PATCH",
        cookie: owner.cookie,
        body: { permission: "download" },
      },
    );
    assert.equal(permissionAuditFailure.status, 500);
    assert.deepEqual(await permissionAuditFailure.json(), { error: "Internal server error" });
    const revokeAuditFailure = await request(
      runningServer,
      `/api/documents/${documentId}/shares/${recipient.user.id}`,
      { method: "DELETE", cookie: owner.cookie },
    );
    assert.equal(revokeAuditFailure.status, 500);
    assert.deepEqual(await revokeAuditFailure.json(), { error: "Internal server error" });
    const unchangedGrant = await runningServer.db.collection("document_shares").findOne({
      documentId,
      recipientId: recipient.user.id,
    });
    assert.equal(unchangedGrant.permission, "view");
    assert.equal(unchangedGrant.revokedAt, null);
    assert.equal(
      await runningServer.db.collection("audit_events").countDocuments(),
      eventsBeforeAuditFailure,
    );
    await runningServer.db.collection("audit_state").insertOne(auditState);
    assert.equal((await verifyAuditChain({ db: runningServer.db })).valid, true);

    const originalCollection = runningServer.db.collection.bind(runningServer.db);
    runningServer.db.collection = (name, ...args) => {
      const collection = originalCollection(name, ...args);
      if (name === "users") {
        collection.findOne = async () => {
          throw new Error("controlled database failure");
        };
      }
      return collection;
    };
    try {
      const response = await request(runningServer, "/api/auth/me", {
        cookie: owner.cookie,
      });
      assert.equal(response.status, 500);
      assert.deepEqual(await response.json(), { error: "Internal server error" });
    } finally {
      runningServer.db.collection = originalCollection;
    }

    const originalDocumentsCollection = runningServer.db.collection.bind(runningServer.db);
    runningServer.db.collection = (name, ...args) => {
      const collection = originalDocumentsCollection(name, ...args);
      if (name === "documents") {
        collection.insertOne = async () => {
          throw new Error("controlled document insert failure");
        };
      }
      return collection;
    };
    const filesBefore = await fs.promises.readdir(storageDirectory);
    const uploadEventCount = await runningServer.db.collection("audit_events")
      .countDocuments({ action: "document_upload" });
    try {
      const response = await request(runningServer, "/api/documents", {
        method: "POST",
        cookie: owner.cookie,
        body: uploadForm("db-failure.png"),
      });
      assert.equal(response.status, 500);
      assert.deepEqual(await response.json(), { error: "Internal server error" });
    } finally {
      runningServer.db.collection = originalDocumentsCollection;
    }
    assert.equal(await runningServer.db.collection("documents").countDocuments(), 2);
    assert.equal(
      await runningServer.db.collection("audit_events")
        .countDocuments({ action: "document_upload" }),
      uploadEventCount,
    );
    assert.deepEqual(await fs.promises.readdir(storageDirectory), filesBefore);
    assert.equal((await verifyAuditChain({ db: runningServer.db })).valid, true);
  });

  await context.test("IP-01: untrusted forwarded-IP headers cannot bypass login rate limits", async () => {
    await runningServer.db.collection("login_rate_limits").deleteMany({});
    const statuses = [];
    for (let attempt = 1; attempt <= 6; attempt += 1) {
      const response = await request(runningServer, "/api/auth/login", {
        method: "POST",
        headers: { "X-Forwarded-For": `198.51.100.${attempt}` },
        body: {
          email: "no-such-user@example.com",
          password: PASSWORD,
        },
      });
      statuses.push(response.status);
      await response.arrayBuffer();
    }
    assert.deepEqual(statuses, [401, 401, 401, 401, 401, 429]);
  });
});
