const { GENESIS_HASH } = require("./audit/chain");

async function initializeDatabase(db) {
  await db.collection("users").createIndex(
    { email: 1 },
    { unique: true, name: "users_email_unique" },
  );
  await db.collection("audit_events").createIndex(
    { sequence: 1 },
    { unique: true, name: "audit_events_sequence_unique" },
  );
  await db.collection("documents").createIndex(
    { ownerId: 1, uploadedAt: -1 },
    { name: "documents_owner_uploaded_at" },
  );
  await db.collection("audit_state").updateOne(
    { _id: "global" },
    { $setOnInsert: { sequence: 0, hash: GENESIS_HASH } },
    { upsert: true },
  );
}

module.exports = { initializeDatabase };
