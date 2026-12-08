const { appendAuditEvent } = require("./events");

async function appendLoginAuditEvent({ client, db, actorId }) {
  return appendAuditEvent({
    client,
    db,
    actorId,
    action: "login",
    documentId: null,
    details: { method: "password" },
  });
}

module.exports = { appendLoginAuditEvent };
