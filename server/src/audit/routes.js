const express = require("express");
const { ObjectId } = require("mongodb");
const { verifyAuditChain } = require("./chain");
const { requireAuth } = require("../auth/middleware");

const AUDIT_PAGE_SIZE = 200;

function createAuditRouter({ db, cookieOptions }) {
  const router = express.Router();
  const requireCurrentUser = requireAuth(db, cookieOptions);

  router.get("/", requireCurrentUser, async (request, response, next) => {
    try {
      const chain = await verifyAuditChain({ db });
      let filter;
      if (request.user.role === "admin") {
        filter = {};
      } else {
        const ownedDocuments = await db.collection("documents")
          .find({ ownerId: request.user.id })
          .project({ _id: 1 })
          .toArray();
        const documentIds = ownedDocuments.map((document) => document._id);
        filter = {
          $or: [
            { documentId: { $in: documentIds } },
            { documentId: null, actorId: request.user.id, action: "login" },
          ],
        };
      }

      const events = await db.collection("audit_events")
        .find(filter)
        .sort({ sequence: -1 })
        .limit(AUDIT_PAGE_SIZE)
        .toArray();
      const documentIds = [...new Set(
        events.map((event) => event.documentId).filter(Boolean),
      )];
      const actorIds = [...new Set(events.map((event) => event.actorId))]
        .filter((id) => /^[a-f\d]{24}$/i.test(id))
        .map((id) => new ObjectId(id));
      const [documents, actors] = await Promise.all([
        documentIds.length === 0
          ? []
          : db.collection("documents")
            .find({ _id: { $in: documentIds } })
            .project({ originalFilename: 1 })
            .toArray(),
        actorIds.length === 0
          ? []
          : db.collection("users")
            .find({ _id: { $in: actorIds } })
            .project({ name: 1, email: 1 })
            .toArray(),
      ]);
      const documentById = new Map(
        documents.map((document) => [document._id, document]),
      );
      const actorById = new Map(
        actors.map((actor) => [actor._id.toString(), actor]),
      );

      return response.status(200).json({
        chain: {
          valid: chain.valid,
          checkedCount: chain.checkedCount,
          firstInvalidSequence: chain.firstInvalidSequence,
        },
        events: events.map((event) => {
          const actor = actorById.get(event.actorId);
          const document = event.documentId
            ? documentById.get(event.documentId)
            : null;
          return {
            eventId: event.eventId || String(event._id),
            actor: {
              id: event.actorId,
              name: actor ? actor.name : "Unknown user",
              email: actor ? actor.email : null,
            },
            action: event.action,
            document: document
              ? { id: event.documentId, originalFilename: document.originalFilename }
              : null,
            timestamp: event.timestamp,
            verified: chain.statusBySequence.get(event.sequence) === true,
          };
        }),
      });
    } catch (error) {
      return next(error);
    }
  });

  return router;
}

module.exports = { createAuditRouter };
