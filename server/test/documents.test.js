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
const {
  GENESIS_HASH,
  hashAuditEvent,
  verifyAuditChain,
} = require("../src/audit/chain");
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
  const origin = new URL(instance.url);
  origin.protocol = "https:";
  const headers = {
    "X-Forwarded-Proto": "https",
    Origin: origin.origin,
  };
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

test("audit trail records security actions once, verifies concurrent writes, and enforces read-only ownership", async (context) => {
  const replicaSet = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  const tempDirectory = await fs.promises.mkdtemp(
    path.join(os.tmpdir(), "trustvault-audit-"),
  );
  let runningServer;
  context.after(async () => {
    await stopServer(runningServer);
    await replicaSet.stop();
    await fs.promises.rm(tempDirectory, { recursive: true, force: true });
  });
  runningServer = await startServer(
    replicaSet.getUri(),
    path.join(tempDirectory, "private-files"),
  );

  assert.equal(
    await responseStatus(apiRequest(runningServer, "/api/audit")),
    401,
  );
  const owner = await createUser(runningServer, "Audit Owner", "audit-owner@example.com");
  const recipient = await createUser(
    runningServer,
    "Audit Recipient",
    "audit-recipient@example.com",
  );
  const upload = await apiRequest(runningServer, "/api/documents", {
    method: "POST",
    cookie: owner.cookie,
    body: uploadForm("audit-private.png"),
  });
  assert.equal(upload.status, 201);
  const { document } = await upload.json();

  const share = await apiRequest(
    runningServer,
    `/api/documents/${document.id}/shares`,
    {
      method: "POST",
      cookie: owner.cookie,
      body: { email: recipient.user.email, permission: "download" },
    },
  );
  assert.equal(share.status, 201);
  await share.arrayBuffer();
  const permissionChange = await apiRequest(
    runningServer,
    `/api/documents/${document.id}/shares/${recipient.user.id}`,
    {
      method: "PATCH",
      cookie: owner.cookie,
      body: { permission: "view" },
    },
  );
  assert.equal(permissionChange.status, 200);
  await permissionChange.arrayBuffer();
  const view = await apiRequest(
    runningServer,
    `/api/documents/${document.id}/view`,
    { cookie: owner.cookie },
  );
  assert.equal(view.status, 200);
  await view.arrayBuffer();
  const download = await apiRequest(
    runningServer,
    `/api/documents/${document.id}/content`,
    { cookie: owner.cookie },
  );
  assert.equal(download.status, 200);
  await download.arrayBuffer();
  const revoke = await apiRequest(
    runningServer,
    `/api/documents/${document.id}/shares/${recipient.user.id}`,
    { method: "DELETE", cookie: owner.cookie },
  );
  assert.equal(revoke.status, 204);
  await revoke.arrayBuffer();

  let events = await runningServer.db.collection("audit_events")
    .find().sort({ sequence: 1 }).toArray();
  const countAction = (action) =>
    events.filter((event) => event.action === action).length;
  assert.equal(countAction("login"), 2);
  assert.equal(countAction("document_upload"), 1);
  assert.equal(countAction("document_share"), 2);
  assert.equal(countAction("document_share_revoked"), 1);
  assert.equal(countAction("document_view"), 1);
  assert.equal(countAction("document_download"), 1);
  assert.equal(new Set(events.map((event) => event.eventId)).size, events.length);
  assert.ok(events.every((event) => auditEventHasValidHash(event)));
  assert.ok(events.every((event, index) =>
    event.sequence === index + 1 &&
    event.previousHash === (index === 0 ? GENESIS_HASH : events[index - 1].hash)));
  assert.deepEqual(await verifyAuditChain({ db: runningServer.db }), {
    valid: true,
    checkedCount: events.length,
    firstInvalidSequence: null,
    statusBySequence: new Map(events.map((event) => [event.sequence, true])),
  });

  const ownerAuditResponse = await apiRequest(runningServer, "/api/audit", {
    cookie: owner.cookie,
  });
  assert.equal(ownerAuditResponse.status, 200);
  const ownerAudit = await ownerAuditResponse.json();
  assert.equal(ownerAudit.chain.valid, true);
  assert.equal(ownerAudit.events.length, 7);
  assert.ok(ownerAudit.events.every((event) => event.verified));
  assert.ok(ownerAudit.events.every((event) =>
    event.document === null || event.document.id === document.id));
  assert.equal(
    ownerAudit.events.find((event) => event.action === "document_upload")
      .document.originalFilename,
    "audit-private.png",
  );

  const recipientAuditResponse = await apiRequest(runningServer, "/api/audit", {
    cookie: recipient.cookie,
  });
  assert.equal(recipientAuditResponse.status, 200);
  const recipientAudit = await recipientAuditResponse.json();
  assert.deepEqual(
    recipientAudit.events.map((event) => event.action),
    ["login"],
  );
  assert.equal(recipientAudit.events[0].actor.id, recipient.user.id);
  assert.ok(!JSON.stringify(recipientAudit).includes(document.id));

  for (const method of ["POST", "PUT", "PATCH", "DELETE"]) {
    assert.equal(
      await responseStatus(apiRequest(runningServer, "/api/audit", {
        method,
        cookie: owner.cookie,
        body: { actorId: recipient.user.id, timestamp: "2000-01-01T00:00:00Z" },
      })),
      404,
    );
  }
  assert.equal(
    await responseStatus(apiRequest(
      runningServer,
      `/api/audit/${events[0].eventId}`,
      { method: "DELETE", cookie: owner.cookie },
    )),
    404,
  );

  const admin = await createUser(runningServer, "Audit Admin", "audit-admin@example.com");
  await runningServer.db.collection("users").updateOne(
    { _id: new ObjectId(admin.user.id) },
    { $set: { role: "admin" } },
  );
  const adminAuditResponse = await apiRequest(runningServer, "/api/audit", {
    cookie: admin.cookie,
  });
  assert.equal(adminAuditResponse.status, 200);
  const adminAudit = await adminAuditResponse.json();
  assert.equal(adminAudit.events.length, events.length + 1);
  assert.ok(adminAudit.events.some((event) => event.actor.id === owner.user.id));
  assert.ok(adminAudit.events.some((event) => event.actor.id === recipient.user.id));

  const concurrentViews = await Promise.all(
    Array.from({ length: 8 }, () => apiRequest(
      runningServer,
      `/api/documents/${document.id}/view`,
      { cookie: owner.cookie },
    )),
  );
  assert.ok(concurrentViews.every((response) => response.status === 200));
  await Promise.all(concurrentViews.map((response) => response.arrayBuffer()));
  const concurrentVerification = await verifyAuditChain({ db: runningServer.db });
  assert.equal(concurrentVerification.valid, true);
  events = await runningServer.db.collection("audit_events")
    .find({ action: "document_view" })
    .toArray();
  assert.equal(events.length, 9);

  const validHead = await runningServer.db.collection("audit_state")
    .findOne({ _id: "global" });
  const invalidHeadHash = validHead.hash === "0".repeat(64)
    ? "1".repeat(64)
    : "0".repeat(64);
  await runningServer.db.collection("audit_state").updateOne(
    { _id: "global" },
    { $set: { hash: invalidHeadHash } },
  );
  const invalidHeadVerification = await verifyAuditChain({ db: runningServer.db });
  assert.equal(invalidHeadVerification.valid, false);
  assert.equal(
    invalidHeadVerification.firstInvalidSequence,
    validHead.sequence,
  );
  assert.equal(invalidHeadVerification.statusBySequence.get(validHead.sequence), false);
  await runningServer.db.collection("audit_state").updateOne(
    { _id: "global" },
    { $set: { hash: validHead.hash } },
  );
  assert.equal((await verifyAuditChain({ db: runningServer.db })).valid, true);

  const tamperedEvent = await runningServer.db.collection("audit_events")
    .findOne({ action: "document_upload" });
  await runningServer.db.collection("audit_events").updateOne(
    { _id: tamperedEvent._id },
    { $set: { "details.fileSize": tamperedEvent.details.fileSize + 1 } },
  );
  const tamperedVerification = await verifyAuditChain({ db: runningServer.db });
  assert.equal(tamperedVerification.valid, false);
  assert.equal(tamperedVerification.firstInvalidSequence, tamperedEvent.sequence);
  const tamperedAuditResponse = await apiRequest(runningServer, "/api/audit", {
    cookie: owner.cookie,
  });
  const tamperedAudit = await tamperedAuditResponse.json();
  assert.equal(tamperedAudit.chain.valid, false);
  assert.equal(
    tamperedAudit.events.find((event) => event.eventId === tamperedEvent.eventId).verified,
    false,
  );

  await runningServer.db.collection("audit_state").deleteOne({ _id: "global" });
  const viewWhenAuditUnavailable = await apiRequest(
    runningServer,
    `/api/documents/${document.id}/view`,
    { cookie: owner.cookie },
  );
  assert.equal(viewWhenAuditUnavailable.status, 500);
  assert.notDeepEqual(
    Buffer.from(await viewWhenAuditUnavailable.arrayBuffer()),
    PNG_BYTES,
  );
  const uploadWhenAuditUnavailable = await apiRequest(runningServer, "/api/documents", {
    method: "POST",
    cookie: owner.cookie,
    body: uploadForm("audit-failure.png"),
  });
  assert.equal(uploadWhenAuditUnavailable.status, 500);
  await uploadWhenAuditUnavailable.arrayBuffer();
  assert.equal(
    await runningServer.db.collection("documents").countDocuments(),
    1,
  );
  assert.equal(
    (await fs.promises.readdir(path.join(tempDirectory, "private-files"))).length,
    1,
  );
});

test("dashboard summaries use current document and permission data and admin metrics are restricted", async (context) => {
  const replicaSet = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  const tempDirectory = await fs.promises.mkdtemp(
    path.join(os.tmpdir(), "trustvault-dashboard-"),
  );
  let runningServer;
  context.after(async () => {
    await stopServer(runningServer);
    await replicaSet.stop();
    await fs.promises.rm(tempDirectory, { recursive: true, force: true });
  });
  runningServer = await startServer(
    replicaSet.getUri(),
    path.join(tempDirectory, "private-files"),
  );

  const owner = await createUser(runningServer, "Dashboard Owner", "dashboard-owner@example.com");
  const recipient = await createUser(
    runningServer,
    "Dashboard Recipient",
    "dashboard-recipient@example.com",
  );
  const initialDashboard = await apiRequest(runningServer, "/api/dashboard", {
    cookie: owner.cookie,
  });
  assert.deepEqual(await initialDashboard.json(), {
    ownedDocuments: 0,
    documentsSharedWithOthers: 0,
    documentsSharedWithMe: 0,
  });
  assert.equal(
    await responseStatus(apiRequest(runningServer, "/api/admin/dashboard")),
    401,
  );
  assert.equal(
    await responseStatus(apiRequest(runningServer, "/api/admin/dashboard", {
      cookie: owner.cookie,
    })),
    403,
  );

  const upload = await apiRequest(runningServer, "/api/documents", {
    method: "POST",
    cookie: owner.cookie,
    body: uploadForm("dashboard.png"),
  });
  assert.equal(upload.status, 201);
  const { document } = await upload.json();
  const grant = await apiRequest(
    runningServer,
    `/api/documents/${document.id}/shares`,
    {
      method: "POST",
      cookie: owner.cookie,
      body: { email: recipient.user.email, permission: "view" },
    },
  );
  assert.equal(grant.status, 201);
  await grant.arrayBuffer();

  const ownerDashboard = await apiRequest(runningServer, "/api/dashboard", {
    cookie: owner.cookie,
  });
  assert.deepEqual(await ownerDashboard.json(), {
    ownedDocuments: 1,
    documentsSharedWithOthers: 1,
    documentsSharedWithMe: 0,
  });
  const recipientDashboard = await apiRequest(runningServer, "/api/dashboard", {
    cookie: recipient.cookie,
  });
  assert.deepEqual(await recipientDashboard.json(), {
    ownedDocuments: 0,
    documentsSharedWithOthers: 0,
    documentsSharedWithMe: 1,
  });

  const admin = await createUser(
    runningServer,
    "Dashboard Admin",
    "dashboard-admin@example.com",
  );
  await runningServer.db.collection("users").updateOne(
    { _id: new ObjectId(admin.user.id) },
    { $set: { role: "admin" } },
  );
  const adminMetrics = await apiRequest(runningServer, "/api/admin/dashboard", {
    cookie: admin.cookie,
  });
  assert.deepEqual(await adminMetrics.json(), {
    users: 3,
    documents: 1,
    activeShares: 1,
    auditEvents: 5,
  });

  const revoke = await apiRequest(
    runningServer,
    `/api/documents/${document.id}/shares/${recipient.user.id}`,
    { method: "DELETE", cookie: owner.cookie },
  );
  assert.equal(revoke.status, 204);
  await revoke.arrayBuffer();
  const recipientDashboardAfterRevoke = await apiRequest(
    runningServer,
    "/api/dashboard",
    { cookie: recipient.cookie },
  );
  assert.equal(
    (await recipientDashboardAfterRevoke.json()).documentsSharedWithMe,
    0,
  );
});
