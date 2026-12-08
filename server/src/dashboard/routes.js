const express = require("express");
const { requireAuth, requireRole } = require("../auth/middleware");

const ACTIVE_PERMISSIONS = ["view", "download"];

function createDashboardRouter({ db, cookieOptions }) {
  const router = express.Router();
  const requireCurrentUser = requireAuth(db, cookieOptions);

  router.get("/", requireCurrentUser, async (request, response, next) => {
    try {
      const ownedDocuments = await db.collection("documents")
        .find({ ownerId: request.user.id })
        .project({ _id: 1 })
        .toArray();
      const ownedDocumentIds = ownedDocuments.map((document) => document._id);
      const [sharedWithOthersIds, sharedWithMeIds] = await Promise.all([
        ownedDocumentIds.length === 0
          ? []
          : db.collection("document_shares").distinct("documentId", {
            documentId: { $in: ownedDocumentIds },
            recipientId: { $ne: request.user.id },
            revokedAt: null,
            permission: { $in: ACTIVE_PERMISSIONS },
          }),
        db.collection("document_shares").distinct("documentId", {
          recipientId: request.user.id,
          revokedAt: null,
          permission: { $in: ACTIVE_PERMISSIONS },
        }),
      ]);
      const sharedWithMeCount = sharedWithMeIds.length === 0
        ? 0
        : await db.collection("documents").countDocuments({
          _id: { $in: sharedWithMeIds },
        });

      return response.status(200).json({
        ownedDocuments: ownedDocumentIds.length,
        documentsSharedWithOthers: sharedWithOthersIds.length,
        documentsSharedWithMe: sharedWithMeCount,
      });
    } catch (error) {
      return next(error);
    }
  });

  return router;
}

function createAdminDashboardRouter({ db, cookieOptions }) {
  const router = express.Router();
  const requireCurrentUser = requireAuth(db, cookieOptions);

  router.get(
    "/",
    requireCurrentUser,
    requireRole("admin"),
    async (_request, response, next) => {
      try {
        const [users, documents, activeShares, auditEvents] = await Promise.all([
          db.collection("users").countDocuments(),
          db.collection("documents").countDocuments(),
          db.collection("document_shares").countDocuments({
            revokedAt: null,
            permission: { $in: ACTIVE_PERMISSIONS },
          }),
          db.collection("audit_events").countDocuments(),
        ]);
        return response.status(200).json({
          users,
          documents,
          activeShares,
          auditEvents,
        });
      } catch (error) {
        return next(error);
      }
    },
  );

  return router;
}

module.exports = { createAdminDashboardRouter, createDashboardRouter };
