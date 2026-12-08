const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const { MongoStore } = require("connect-mongo");
const { MongoClient, ObjectId } = require("mongodb");
const { MongoMemoryReplSet } = require("mongodb-memory-server");
const { RateLimiterMongo } = require("rate-limiter-flexible");
const { createApp } = require("../src/app");
const { hashAuditEvent } = require("../src/audit/chain");
const { initializeDatabase } = require("../src/database");
const { resolveStorageDirectory } = require("../src/documents");

const DB_NAME = "trustvault_documents_test";
const SESSION_SECRET = "documents-test-session-secret-with-more-than-32-bytes";
const PASSWORD = "Correct horse battery staple 4!";
const PNG_BYTES = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/lqkAAAAASUVORK5CYII=",
  "base64",
);

async function startServer(uri, documentStorageDirectory) {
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
    production: true,
    documentStorageDirectory,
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
    url: `http://127.0.0.1:${server.address().port}`,
  };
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

async function apiRequest(instance, requestPath, options = {}) {
  const headers = { "X-Forwarded-Proto": "https" };
  if (options.cookie) {
    headers.Cookie = options.cookie;
  }
  if (options.body instanceof FormData || Buffer.isBuffer(options.body)) {
    headers["X-Requested-With"] = "fetch";
  } else if (options.body !== undefined) {
    headers["Content-Type"] = "application/json";
  }
  if (options.headers) {
    Object.assign(headers, options.headers);
  }
  return fetch(`${instance.url}${requestPath}`, {
    method: options.method || "GET",
    headers,
    body: options.body instanceof FormData || Buffer.isBuffer(options.body)
      ? options.body
      : options.body === undefined
        ? undefined
        : JSON.stringify(options.body),
  });
}

async function responseStatus(requestPromise) {
  const response = await requestPromise;
  await response.arrayBuffer();
  return response.status;
}

function sessionCookie(response) {
  const cookie = response.headers.get("set-cookie");
  assert.ok(cookie);
  return cookie.split(";")[0];
}

async function createUser(instance, name, email) {
  const registration = await apiRequest(instance, "/api/auth/register", {
    method: "POST",
    body: { name, email, password: PASSWORD },
  });
  assert.equal(registration.status, 201);
  await registration.arrayBuffer();
  const login = await apiRequest(instance, "/api/auth/login", {
    method: "POST",
    body: { email, password: PASSWORD },
  });
  assert.equal(login.status, 200);
  return {
    cookie: sessionCookie(login),
    user: (await login.json()).user,
  };
}

function uploadForm(filename, bytes = PNG_BYTES, mimeType = "application/octet-stream") {
  const body = new FormData();
  body.append("file", new Blob([bytes], { type: mimeType }), filename);
  return body;
}

function rawMultipart(filename, bytes) {
  const boundary = `----TrustVault${randomUUID()}`;
  const body = Buffer.concat([
    Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${filename}"\r\nContent-Type: application/pdf\r\n\r\n`,
    ),
    bytes,
    Buffer.from(`\r\n--${boundary}--\r\n`),
  ]);
  return { boundary, body };
}

function auditEventHasValidHash(event) {
  const { _id, hash, ...payload } = event;
  return hashAuditEvent(payload) === hash;
}

test("documents are validated, private, owner-scoped, and audited", async (context) => {
  const replicaSet = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  const tempDirectory = await fs.promises.mkdtemp(
    path.join(os.tmpdir(), "trustvault-documents-"),
  );
  const storageDirectory = path.join(tempDirectory, "private-files");
  let runningServer;
  context.after(async () => {
    await stopServer(runningServer);
    await replicaSet.stop();
    await fs.promises.rm(tempDirectory, { recursive: true, force: true });
  });
  runningServer = await startServer(replicaSet.getUri(), storageDirectory);

  const unauthenticatedUpload = await apiRequest(runningServer, "/api/documents", {
    method: "POST",
    body: uploadForm("unauthenticated.png"),
  });
  assert.equal(unauthenticatedUpload.status, 401);
  await unauthenticatedUpload.arrayBuffer();
  assert.equal((await fs.promises.readdir(storageDirectory).catch(() => [])).length, 0);

  const owner = await createUser(runningServer, "Owner", "owner@example.com");
  const otherUser = await createUser(runningServer, "Other", "other@example.com");
  const thirdUser = await createUser(runningServer, "Third", "third@example.com");
  const uploadResponse = await apiRequest(runningServer, "/api/documents", {
    method: "POST",
    cookie: owner.cookie,
    body: uploadForm("private.png"),
  });
  assert.equal(uploadResponse.status, 201);
  const { document } = await uploadResponse.json();
  assert.equal(document.ownerId, owner.user.id);
  assert.equal(document.originalFilename, "private.png");
  assert.equal(document.mimeType, "image/png");
  assert.equal(document.fileSize, PNG_BYTES.length);
  assert.equal(document.isPrivate, true);
  assert.ok(Number.isFinite(Date.parse(document.uploadedAt)));
  assert.equal("storageKey" in document, false);
  assert.equal(JSON.stringify(document).includes(storageDirectory), false);

  const storedDocument = await runningServer.db.collection("documents").findOne({
    _id: document.id,
  });
  assert.equal(storedDocument.ownerId, owner.user.id);
  assert.match(storedDocument.storageKey, /^[a-f\d]{64}$/);
  assert.equal(storedDocument.isPrivate, true);
  assert.deepEqual(
    await fs.promises.readFile(path.join(storageDirectory, storedDocument.storageKey)),
    PNG_BYTES,
  );
  assert.equal(
    isWithin(path.resolve(__dirname, "../../client"), storageDirectory),
    false,
  );

  const ownerList = await apiRequest(runningServer, "/api/documents", {
    cookie: owner.cookie,
  });
  assert.deepEqual(
    (await ownerList.json()).documents.map((entry) => entry.id),
    [document.id],
  );
  const ownerDetails = await apiRequest(
    runningServer,
    `/api/documents/${document.id}`,
    { cookie: owner.cookie },
  );
  assert.equal(ownerDetails.status, 200);
  await ownerDetails.arrayBuffer();

  const download = await apiRequest(
    runningServer,
    `/api/documents/${document.id}/content`,
    { cookie: owner.cookie },
  );
  assert.equal(download.status, 200);
  assert.equal(download.headers.get("content-type"), "image/png");
  assert.equal(download.headers.get("x-content-type-options"), "nosniff");
  assert.match(download.headers.get("cache-control"), /no-store/);
  assert.match(download.headers.get("content-disposition"), /^attachment;/);
  assert.deepEqual(Buffer.from(await download.arrayBuffer()), PNG_BYTES);
  const ownerView = await apiRequest(
    runningServer,
    `/api/documents/${document.id}/view`,
    { cookie: owner.cookie },
  );
  assert.equal(ownerView.status, 200);
  assert.match(ownerView.headers.get("content-disposition"), /^inline;/);
  assert.deepEqual(Buffer.from(await ownerView.arrayBuffer()), PNG_BYTES);

  const otherList = await apiRequest(runningServer, "/api/documents", {
    cookie: otherUser.cookie,
  });
  assert.deepEqual((await otherList.json()).documents, []);
  assert.equal(
    await responseStatus(apiRequest(
      runningServer,
      `/api/documents/${document.id}`,
      { cookie: otherUser.cookie },
    )),
    404,
  );
  assert.equal(
    await responseStatus(apiRequest(
      runningServer,
      `/api/documents/${document.id}/content`,
      { cookie: otherUser.cookie },
    )),
    404,
  );
  assert.equal(
    await responseStatus(apiRequest(
      runningServer,
      `/api/documents/${document.id}/view`,
      { cookie: otherUser.cookie },
    )),
    404,
  );
  assert.equal(
    await responseStatus(apiRequest(
      runningServer,
      `/api/documents/${document.id}/shares`,
      {
        method: "POST",
        cookie: otherUser.cookie,
        body: { email: thirdUser.user.email, permission: "view" },
      },
    )),
    404,
  );
  assert.equal(
    await responseStatus(apiRequest(
      runningServer,
      `/api/documents/${document.id}/shares/${otherUser.user.id}`,
      { method: "DELETE", cookie: otherUser.cookie },
    )),
    404,
  );
  assert.equal(
    await responseStatus(apiRequest(
      runningServer,
      `/api/documents/${randomUUID()}`,
      { cookie: owner.cookie },
    )),
    404,
  );
  assert.equal(
    await responseStatus(apiRequest(
      runningServer,
      "/api/documents/not-a-document-id",
      { cookie: owner.cookie },
    )),
    404,
  );

  const publicFileRequest = await apiRequest(
    runningServer,
    `/private-files/${storedDocument.storageKey}`,
  );
  assert.equal(publicFileRequest.status, 404);
  await publicFileRequest.arrayBuffer();
  const staticFileRequest = await apiRequest(
    runningServer,
    `/server/private-storage/${storedDocument.storageKey}`,
  );
  assert.equal(staticFileRequest.status, 404);
  await staticFileRequest.arrayBuffer();

  const emptyShareList = await apiRequest(
    runningServer,
    `/api/documents/${document.id}/shares`,
    { cookie: owner.cookie },
  );
  assert.deepEqual((await emptyShareList.json()).shares, []);

  const invalidPermission = await apiRequest(
    runningServer,
    `/api/documents/${document.id}/shares`,
    {
      method: "POST",
      cookie: owner.cookie,
      body: { email: otherUser.user.email, permission: "edit" },
    },
  );
  assert.equal(invalidPermission.status, 400);
  await invalidPermission.arrayBuffer();

  const ownershipInjection = await apiRequest(
    runningServer,
    `/api/documents/${document.id}/shares`,
    {
      method: "POST",
      cookie: owner.cookie,
      body: {
        email: otherUser.user.email,
        permission: "view",
        ownerId: otherUser.user.id,
      },
    },
  );
  assert.equal(ownershipInjection.status, 400);
  await ownershipInjection.arrayBuffer();

  const missingRecipient = await apiRequest(
    runningServer,
    `/api/documents/${document.id}/shares`,
    {
      method: "POST",
      cookie: owner.cookie,
      body: { email: "missing@example.com", permission: "view" },
    },
  );
  assert.equal(missingRecipient.status, 404);
  await missingRecipient.arrayBuffer();

  const viewShareResponse = await apiRequest(
    runningServer,
    `/api/documents/${document.id}/shares`,
    {
      method: "POST",
      cookie: owner.cookie,
      body: { email: ` ${otherUser.user.email.toUpperCase()} `, permission: "view" },
    },
  );
  assert.equal(viewShareResponse.status, 201);
  assert.equal((await viewShareResponse.json()).share.permission, "view");

  const ownerShares = await apiRequest(
    runningServer,
    `/api/documents/${document.id}/shares`,
    { cookie: owner.cookie },
  );
  const currentShares = (await ownerShares.json()).shares;
  assert.equal(currentShares.length, 1);
  assert.equal(currentShares[0].recipientId, otherUser.user.id);
  assert.equal(currentShares[0].email, otherUser.user.email);
  assert.equal(currentShares[0].permission, "view");
  const storedShare = await runningServer.db.collection("document_shares").findOne({
    documentId: document.id,
    recipientId: otherUser.user.id,
  });
  assert.equal("token" in storedShare, false);
  assert.equal("shareToken" in storedShare, false);

  const sharedDocuments = await apiRequest(runningServer, "/api/documents", {
    cookie: otherUser.cookie,
  });
  const sharedDocument = (await sharedDocuments.json()).documents[0];
  assert.equal(sharedDocument.id, document.id);
  assert.equal(sharedDocument.accessLevel, "view");

  const viewDetailsResponse = await apiRequest(
    runningServer,
    `/api/documents/${document.id}`,
    { cookie: otherUser.cookie },
  );
  const viewDetails = (await viewDetailsResponse.json()).document;
  assert.equal(viewDetails.accessLevel, "view");
  assert.equal(viewDetails.canManageShares, false);

  const viewContent = await apiRequest(
    runningServer,
    `/api/documents/${document.id}/view`,
    { cookie: otherUser.cookie },
  );
  assert.equal(viewContent.status, 200);
  assert.match(viewContent.headers.get("content-disposition"), /^inline;/);
  assert.deepEqual(Buffer.from(await viewContent.arrayBuffer()), PNG_BYTES);
  assert.equal(
    await responseStatus(apiRequest(
      runningServer,
      `/api/documents/${document.id}/content`,
      { cookie: otherUser.cookie },
    )),
    403,
  );

  const recipientAttemptsShare = await responseStatus(apiRequest(
    runningServer,
    `/api/documents/${document.id}/shares`,
    {
      method: "POST",
      cookie: otherUser.cookie,
      body: { email: thirdUser.user.email, permission: "download" },
    },
  ));
  assert.equal(recipientAttemptsShare, 404);
  assert.equal(
    await responseStatus(apiRequest(
      runningServer,
      `/api/documents/${document.id}/shares/${otherUser.user.id}`,
      { method: "DELETE", cookie: otherUser.cookie },
    )),
    404,
  );
  assert.equal(
    await responseStatus(apiRequest(
      runningServer,
      `/api/documents/${document.id}/shares/${otherUser.user.id}`,
      {
        method: "PATCH",
        cookie: otherUser.cookie,
        body: { permission: "download" },
      },
    )),
    404,
  );

  const changedPermission = await apiRequest(
    runningServer,
    `/api/documents/${document.id}/shares/${otherUser.user.id}`,
    {
      method: "PATCH",
      cookie: owner.cookie,
      body: { permission: "download" },
    },
  );
  assert.equal(changedPermission.status, 200);
  assert.equal((await changedPermission.json()).share.permission, "download");
  const downloadAfterPermissionChange = await apiRequest(
    runningServer,
    `/api/documents/${document.id}/content`,
    { cookie: otherUser.cookie },
  );
  assert.equal(downloadAfterPermissionChange.status, 200);
  assert.deepEqual(
    Buffer.from(await downloadAfterPermissionChange.arrayBuffer()),
    PNG_BYTES,
  );

  const concurrentRevokes = await Promise.all([
    apiRequest(
      runningServer,
      `/api/documents/${document.id}/shares/${otherUser.user.id}`,
      { method: "DELETE", cookie: owner.cookie },
    ),
    apiRequest(
      runningServer,
      `/api/documents/${document.id}/shares/${otherUser.user.id}`,
      { method: "DELETE", cookie: owner.cookie },
    ),
  ]);
  const concurrentRevokeStatuses = await Promise.all(
    concurrentRevokes.map(async (response) => {
      await response.arrayBuffer();
      return response.status;
    }),
  );
  assert.deepEqual(concurrentRevokeStatuses.sort((left, right) => left - right), [204, 404]);
  const ownerRevokeEvents = await runningServer.db.collection("audit_events")
    .find({ action: "document_share_revoked" })
    .toArray();
  assert.equal(ownerRevokeEvents.length, 1);
  assert.equal(ownerRevokeEvents[0].actorId, owner.user.id);
  assert.equal(ownerRevokeEvents[0].documentId, document.id);
  assert.deepEqual(ownerRevokeEvents[0].details, {
    recipientId: otherUser.user.id,
    permission: "download",
  });
  assert.equal(auditEventHasValidHash(ownerRevokeEvents[0]), true);
  const revokedGrant = await runningServer.db.collection("document_shares").findOne({
    documentId: document.id,
    recipientId: otherUser.user.id,
  });
  assert.ok(revokedGrant.revokedAt instanceof Date);
  assert.equal(
    await responseStatus(apiRequest(
      runningServer,
      `/api/documents/${document.id}/shares/${otherUser.user.id}`,
      { method: "DELETE", cookie: owner.cookie },
    )),
    404,
  );
  assert.equal(
    await runningServer.db.collection("audit_events")
      .countDocuments({ action: "document_share_revoked" }),
    1,
  );
  const authenticatedAfterRevocation = await apiRequest(
    runningServer,
    "/api/auth/me",
    { cookie: otherUser.cookie },
  );
  assert.equal(authenticatedAfterRevocation.status, 200);
  await authenticatedAfterRevocation.arrayBuffer();
  assert.equal(
    await responseStatus(apiRequest(
      runningServer,
      `/api/documents/${document.id}`,
      { cookie: otherUser.cookie },
    )),
    404,
  );
  assert.equal(
    await responseStatus(apiRequest(
      runningServer,
      `/api/documents/${document.id}/view?shareToken=${randomUUID()}`,
      { cookie: otherUser.cookie },
    )),
    404,
  );
  assert.equal(
    await responseStatus(apiRequest(
      runningServer,
      `/api/documents/${document.id}/content`,
      { cookie: otherUser.cookie },
    )),
    404,
  );
  const documentsAfterRevocation = await apiRequest(runningServer, "/api/documents", {
    cookie: otherUser.cookie,
  });
  assert.deepEqual((await documentsAfterRevocation.json()).documents, []);

  await runningServer.db.collection("users").updateOne(
    { _id: new ObjectId(thirdUser.user.id) },
    { $set: { role: "admin" } },
  );
  const adminShare = await apiRequest(
    runningServer,
    `/api/documents/${document.id}/shares`,
    {
      method: "POST",
      cookie: thirdUser.cookie,
      body: { email: otherUser.user.email, permission: "view" },
    },
  );
  assert.equal(adminShare.status, 200);
  await adminShare.arrayBuffer();
  assert.equal(
    await responseStatus(apiRequest(
      runningServer,
      `/api/documents/${document.id}`,
      { cookie: otherUser.cookie },
    )),
    200,
  );
  const adminCannotReadDocument = await responseStatus(apiRequest(
    runningServer,
    `/api/documents/${document.id}`,
    { cookie: thirdUser.cookie },
  ));
  assert.equal(adminCannotReadDocument, 404);
  assert.equal(
    await responseStatus(apiRequest(
      runningServer,
      `/api/documents/${document.id}/content`,
      { cookie: thirdUser.cookie },
    )),
    404,
  );
  const adminRevokesShare = await apiRequest(
    runningServer,
    `/api/documents/${document.id}/shares/${otherUser.user.id}`,
    { method: "DELETE", cookie: thirdUser.cookie },
  );
  assert.equal(adminRevokesShare.status, 204);
  const revokeEvents = await runningServer.db.collection("audit_events")
    .find({ action: "document_share_revoked" })
    .sort({ sequence: 1 })
    .toArray();
  assert.equal(revokeEvents.length, 2);
  assert.deepEqual(
    revokeEvents.map((event) => event.actorId),
    [owner.user.id, thirdUser.user.id],
  );
  assert.deepEqual(
    revokeEvents.map((event) => event.details.permission),
    ["download", "view"],
  );
  assert.ok(revokeEvents.every(auditEventHasValidHash));
  for (const event of revokeEvents) {
    const previousEvent = await runningServer.db.collection("audit_events").findOne({
      sequence: event.sequence - 1,
    });
    assert.ok(previousEvent);
    assert.equal(event.previousHash, previousEvent.hash);
  }
  assert.equal(
    await responseStatus(apiRequest(
      runningServer,
      `/api/documents/${document.id}`,
      { cookie: otherUser.cookie },
    )),
    404,
  );

  const mismatchedType = await apiRequest(runningServer, "/api/documents", {
    method: "POST",
    cookie: owner.cookie,
    body: uploadForm("spoofed.pdf", PNG_BYTES, "application/pdf"),
  });
  assert.equal(mismatchedType.status, 415);
  await mismatchedType.arrayBuffer();

  const unsupportedExtension = await apiRequest(runningServer, "/api/documents", {
    method: "POST",
    cookie: owner.cookie,
    body: uploadForm("not-supported.txt", PNG_BYTES),
  });
  assert.equal(unsupportedExtension.status, 415);
  await unsupportedExtension.arrayBuffer();

  const oversizedUpload = await apiRequest(runningServer, "/api/documents", {
    method: "POST",
    cookie: owner.cookie,
    body: uploadForm("too-large.png", Buffer.alloc(10 * 1024 * 1024 + 1, 0x41)),
  });
  assert.equal(oversizedUpload.status, 413);
  await oversizedUpload.arrayBuffer();

  const traversalName = `../../escaped-${randomUUID()}.pdf`;
  const traversalMultipart = rawMultipart(traversalName, Buffer.from("%PDF-1.7\n"));
  const traversalResponse = await apiRequest(runningServer, "/api/documents", {
    method: "POST",
    cookie: owner.cookie,
    headers: {
      "Content-Type": `multipart/form-data; boundary=${traversalMultipart.boundary}`,
    },
    body: traversalMultipart.body,
  });
  assert.equal(traversalResponse.status, 400);
  await traversalResponse.arrayBuffer();
  assert.equal(
    await fs.promises.access(path.resolve(storageDirectory, traversalName))
      .then(() => true)
      .catch(() => false),
    false,
  );
  assert.equal(await runningServer.db.collection("documents").countDocuments(), 1);
  assert.equal((await fs.promises.readdir(storageDirectory)).length, 1);
  assert.equal(
    await runningServer.db.collection("audit_events")
      .countDocuments({ action: "document_upload" }),
    1,
  );
  const uploadAudit = await runningServer.db.collection("audit_events").findOne({
    action: "document_upload",
  });
  assert.equal(uploadAudit.actorId, owner.user.id);
  assert.equal(uploadAudit.documentId, document.id);
});

function isWithin(directory, candidate) {
  const relative = path.relative(directory, candidate);
  return relative === "" || (
    relative !== ".." &&
    !relative.startsWith(`..${path.sep}`) &&
    !path.isAbsolute(relative)
  );
}

test("document storage configuration rejects frontend and public directories", () => {
  const repositoryRoot = path.resolve(__dirname, "../..");
  assert.throws(
    () => resolveStorageDirectory(path.join(repositoryRoot, "client", "dist", "uploads")),
    /outside public and frontend directories/,
  );
  assert.throws(
    () => resolveStorageDirectory(path.join(repositoryRoot, "public", "uploads")),
    /outside public and frontend directories/,
  );
  assert.throws(
    () => resolveStorageDirectory(path.join(repositoryRoot, "dist", "uploads")),
    /outside public and frontend directories/,
  );
});
