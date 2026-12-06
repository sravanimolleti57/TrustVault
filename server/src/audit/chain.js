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
  const canonicalEvent = JSON.stringify(canonicalize(event));
  return createHash("sha256").update(canonicalEvent, "utf8").digest("hex");
}

module.exports = { GENESIS_HASH, hashAuditEvent };
