const DOCUMENT_ID_PATTERN =
  /^[a-f\d]{8}-[a-f\d]{4}-4[a-f\d]{3}-[89ab][a-f\d]{3}-[a-f\d]{12}$/i;
const VALID_PERMISSIONS = ["view", "download"];
const SHARE_MANAGEMENT_ACTIONS = [
  "list_shares",
  "create_share",
  "update_share",
  "revoke_share",
];
const DOCUMENT_ACTIONS = ["view", "download", ...SHARE_MANAGEMENT_ACTIONS];

class DocumentAuthorizationError extends Error {
  constructor(message, status) {
    super(message);
    this.name = "DocumentAuthorizationError";
    this.status = status;
  }
}

function notFound() {
  return new DocumentAuthorizationError("Document not found", 404);
}

function validateCurrentUser(user) {
  if (
    !user ||
    typeof user.id !== "string" ||
    !["user", "admin"].includes(user.role)
  ) {
    throw new DocumentAuthorizationError("Authentication required", 401);
  }
}

async function authorizeDocumentAction({
  db,
  user,
  documentId,
  action,
  session,
}) {
  validateCurrentUser(user);
  if (!DOCUMENT_ACTIONS.includes(action)) {
    throw new Error("Unsupported document action");
  }
  if (typeof documentId !== "string" || !DOCUMENT_ID_PATTERN.test(documentId)) {
    throw notFound();
  }

  const sessionOptions = session ? { session } : {};
  const document = await db.collection("documents").findOne(
    { _id: documentId },
    sessionOptions,
  );
  if (!document) {
    throw notFound();
  }

  const isOwner = document.ownerId === user.id;
  const canManageShares = isOwner || user.role === "admin";
  if (SHARE_MANAGEMENT_ACTIONS.includes(action)) {
    if (!canManageShares) {
      throw notFound();
    }
    return { document, accessLevel: isOwner ? "owner" : null, canManageShares };
  }
  if (isOwner) {
    return { document, accessLevel: "owner", canManageShares };
  }

  const share = await db.collection("document_shares").findOne(
    {
      documentId,
      recipientId: user.id,
      revokedAt: null,
    },
    sessionOptions,
  );
  if (!share || !VALID_PERMISSIONS.includes(share.permission)) {
    throw notFound();
  }
  if (action === "download" && share.permission !== "download") {
    throw new DocumentAuthorizationError("Download permission required", 403);
  }

  return {
    document,
    accessLevel: share.permission,
    canManageShares,
  };
}

async function listAccessibleDocuments({ db, user }) {
  validateCurrentUser(user);

  const shares = await db.collection("document_shares")
    .find({
      recipientId: user.id,
      revokedAt: null,
      permission: { $in: VALID_PERMISSIONS },
    })
    .project({ documentId: 1, permission: 1 })
    .toArray();
  const permissionByDocumentId = new Map(
    shares.map((share) => [share.documentId, share.permission]),
  );
  const sharedDocumentIds = [...permissionByDocumentId.keys()];
  const documents = await db.collection("documents")
    .find({
      $or: [
        { ownerId: user.id },
        { _id: { $in: sharedDocumentIds } },
      ],
    })
    .sort({ uploadedAt: -1 })
    .toArray();

  return documents.map((document) => {
    const isOwner = document.ownerId === user.id;
    return {
      document,
      accessLevel: isOwner ? "owner" : permissionByDocumentId.get(document._id),
      canManageShares: isOwner || user.role === "admin",
    };
  });
}

module.exports = {
  DocumentAuthorizationError,
  authorizeDocumentAction,
  listAccessibleDocuments,
};
