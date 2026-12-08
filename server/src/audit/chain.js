const { createHash } = require("node:crypto");

const GENESIS_HASH = "0".repeat(64);

function canonicalize(value) {
  if (Array.isArray(value)) {
    return value.map(canonicalize);
  }
  if (value !== null && typeof value === "object") {
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map((key) => [key, canonicalize(value[key])]),
    );
  }
  return value;
}

function hashAuditEvent(event) {
  const { _id, hash, ...payload } = event;
  const canonicalEvent = JSON.stringify(canonicalize(payload));
  return createHash("sha256").update(canonicalEvent, "utf8").digest("hex");
}

async function verifyAuditChain({ db }) {
  const events = await db.collection("audit_events")
    .find()
    .sort({ sequence: 1 })
    .toArray();
  const statusBySequence = new Map();
  const eventIds = new Set();
  let valid = true;
  let firstInvalidSequence = null;
  let previousHash = GENESIS_HASH;

  for (let index = 0; index < events.length; index += 1) {
    const event = events[index];
    const sequence = index + 1;
    const duplicateEventId = event.eventId && eventIds.has(event.eventId);
    if (event.eventId) {
      eventIds.add(event.eventId);
    }

    const eventValid =
      event.sequence === sequence &&
      event.previousHash === previousHash &&
      event.hash === hashAuditEvent(event) &&
      !duplicateEventId;
    if (!eventValid) {
      valid = false;
      if (firstInvalidSequence === null) {
        firstInvalidSequence = event.sequence;
      }
    }
    statusBySequence.set(event.sequence, valid);
    previousHash = event.hash;
  }

  const state = await db.collection("audit_state").findOne({ _id: "global" });
  const headValid = Boolean(
    state &&
    state.sequence === events.length &&
    state.hash === (events.length === 0 ? GENESIS_HASH : events[events.length - 1].hash),
  );
  if (!headValid) {
    valid = false;
    if (firstInvalidSequence === null) {
      firstInvalidSequence = events.length > 0 ? events[events.length - 1].sequence : 1;
    }
    if (events.length > 0) {
      statusBySequence.set(events[events.length - 1].sequence, false);
    }
  }

  return {
    valid,
    checkedCount: events.length,
    firstInvalidSequence,
    statusBySequence,
  };
}

module.exports = {
  GENESIS_HASH,
  hashAuditEvent,
  verifyAuditChain,
};
