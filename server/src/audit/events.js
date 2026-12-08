const { randomUUID } = require("node:crypto");
const { GENESIS_HASH, hashAuditEvent } = require("./chain");

async function appendAuditEventInTransaction({
  db,
  session,
  actorId,
  action,
  documentId,
  details,
}) {
  const timestamp = new Date().toISOString();
  const stateCollection = db.collection("audit_state");
  const state = await stateCollection.findOne(
    { _id: "global" },
    { session },
  );
  if (!state || typeof state.sequence !== "number" || !state.hash) {
    throw new Error("Audit chain state is unavailable");
  }

  const event = {
    eventId: randomUUID(),
    sequence: state.sequence + 1,
    actorId: String(actorId),
    action,
    documentId: documentId === null ? null : String(documentId),
    timestamp,
    details,
    previousHash: state.hash || GENESIS_HASH,
  };
  const hash = hashAuditEvent(event);
  const update = await stateCollection.updateOne(
    { _id: "global", sequence: state.sequence, hash: state.hash },
    { $set: { sequence: event.sequence, hash } },
    { session },
  );

  if (update.matchedCount !== 1) {
    throw new Error("Audit chain state changed unexpectedly");
  }

  const insertedEvent = { ...event, hash };
  await db.collection("audit_events").insertOne(insertedEvent, { session });
  return insertedEvent;
}

async function appendAuditEvent({ client, db, actorId, action, documentId, details }) {
  const session = client.startSession();
  let insertedEvent;

  try {
    await session.withTransaction(async () => {
      insertedEvent = await appendAuditEventInTransaction({
        db,
        session,
        actorId,
        action,
        documentId,
        details,
      });
    }, {
      readConcern: { level: "snapshot" },
      writeConcern: { w: "majority" },
      readPreference: "primary",
    });

    return insertedEvent;
  } finally {
    await session.endSession();
  }
}

module.exports = { appendAuditEvent, appendAuditEventInTransaction };
