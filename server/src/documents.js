const { randomBytes, randomUUID } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const express = require("express");
const multer = require("multer");
const { ObjectId } = require("mongodb");
const { z } = require("zod");
const {
  appendAuditEvent,
  appendAuditEventInTransaction,
} = require("./audit/events");
const {
  DocumentAuthorizationError,
  authorizeDocumentAction,
  listAccessibleDocuments,
} = require("./authorization/documents");
const { requireAuth } = require("./auth/middleware");

const MAX_FILE_SIZE = 10 * 1024 * 1024;
const FILE_TYPES = {
  ".pdf": { mimeType: "application/pdf", signature: Buffer.from("%PDF-") },
  ".png": {
    mimeType: "image/png",
    signature: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  },
  ".jpg": { mimeType: "image/jpeg", signature: Buffer.from([0xff, 0xd8, 0xff]) },
  ".jpeg": { mimeType: "image/jpeg", signature: Buffer.from([0xff, 0xd8, 0xff]) },
};
class DocumentUploadError extends Error {
  constructor(message, status) {
    super(message);
    this.name = "DocumentUploadError";
    this.status = status;
  }
}

const createShareSchema = z.object({
  email: z.string().trim().max(254).email().transform((email) => email.toLowerCase()),
  permission: z.enum(["view", "download"]),
}).strict();
const updateShareSchema = z.object({
  permission: z.enum(["view", "download"]),
}).strict();

function validateShareBody(schema) {
  return (request, response, next) => {
    const parsed = schema.safeParse(request.body);
    if (!parsed.success) {
      return response.status(400).json({ error: "Invalid share request" });
    }
    response.locals.validatedShare = parsed.data;
    return next();
  };
}

function isWithinDirectory(directory, candidate) {
  const relative = path.relative(directory, candidate);
  return relative === "" || (
    relative !== ".." &&
    !relative.startsWith(`..${path.sep}`) &&
    !path.isAbsolute(relative)
  );
}

function resolveStorageDirectory(configuredDirectory) {
  const repositoryRoot = path.resolve(__dirname, "../..");
  const storageDirectory = path.resolve(
    configuredDirectory || path.join(__dirname, "..", "private-storage"),
  );
  const publicDirectories = [
    path.join(repositoryRoot, "client"),
    path.join(repositoryRoot, "dist"),
    path.join(repositoryRoot, "build"),
    path.join(repositoryRoot, "public"),
    path.join(repositoryRoot, "static"),
    path.join(repositoryRoot, "server", "dist"),
    path.join(repositoryRoot, "server", "build"),
    path.join(repositoryRoot, "server", "public"),
    path.join(repositoryRoot, "server", "static"),
  ];

  if (publicDirectories.some((directory) =>
    isWithinDirectory(directory, storageDirectory))) {
    throw new Error("Document storage must be outside public and frontend directories");
  }
  return storageDirectory;
}

function isSafeOriginalFilename(filename) {
  return typeof filename === "string" &&
    filename.length > 0 &&
    Buffer.byteLength(filename, "utf8") <= 255 &&
    !/[\\/\u0000-\u001f\u007f]/.test(filename) &&
    filename !== "." &&
    filename !== "..";
}

function validateUploadFile(file) {
  if (!file || !isSafeOriginalFilename(file.originalname)) {
    throw new DocumentUploadError("The filename is invalid.", 400);
  }

  const extension = path.extname(file.originalname).toLowerCase();
  const expectedType = FILE_TYPES[extension];
  if (!expectedType) {
    throw new DocumentUploadError(
      "Only PDF, PNG, and JPEG files are supported.",
      415,
    );
  }
  if (file.size < 1 || file.size > MAX_FILE_SIZE) {
    throw new DocumentUploadError("The file size is invalid.", 400);
  }

  return expectedType;
}

async function sniffMimeType(filePath) {
  const handle = await fs.promises.open(filePath, "r");
  try {
    const signature = Buffer.alloc(8);
    const { bytesRead } = await handle.read(signature, 0, signature.length, 0);
    for (const type of Object.values(FILE_TYPES)) {
      if (
        bytesRead >= type.signature.length &&
        signature.subarray(0, type.signature.length).equals(type.signature)
      ) {
        return type.mimeType;
      }
    }
    return null;
  } finally {
    await handle.close();
  }
}

function publicDocument(document, access) {
  return {
    id: document._id,
    ownerId: document.ownerId,
    originalFilename: document.originalFilename,
    mimeType: document.mimeType,
    fileSize: document.fileSize,
    uploadedAt: document.uploadedAt.toISOString(),
    isPrivate: true,
    accessLevel: access.accessLevel,
    canManageShares: access.canManageShares,
  };
}

function removeFile(filePath) {
  return fs.promises.unlink(filePath).catch((error) => {
    if (error.code !== "ENOENT") {
      throw error;
    }
  });
}

function contentDisposition(filename, disposition) {
  const encoded = encodeURIComponent(filename).replace(
    /['()*]/g,
    (character) => `%${character.charCodeAt(0).toString(16).toUpperCase()}`,
  );
  return `${disposition}; filename="download"; filename*=UTF-8''${encoded}`;
}

async function streamDocument(
  response,
  document,
  storageDirectory,
  disposition,
  next,
  recordAccess,
) {
  if (!/^[a-f\d]{64}$/.test(document.storageKey)) {
    throw new Error("Stored document key is invalid");
  }

  const filePath = path.join(storageDirectory, document.storageKey);
  let handle = await fs.promises.open(filePath, "r");
  try {
    const stats = await handle.stat();
    if (!stats.isFile() || stats.size !== document.fileSize) {
      throw new Error("Stored document file is unavailable");
    }
    await recordAccess();
    response.set({
      "Cache-Control": "private, no-store, max-age=0",
      "Content-Disposition": contentDisposition(document.originalFilename, disposition),
      "Content-Length": String(document.fileSize),
      "Content-Type": document.mimeType,
      "X-Content-Type-Options": "nosniff",
    });
    const stream = handle.createReadStream({ autoClose: true });
    handle = null;
    stream.once("error", (error) => {
      if (response.headersSent) {
        response.destroy(error);
      } else {
        next(error);
      }
    });
    stream.pipe(response);
  } finally {
    if (handle) {
      await handle.close();
    }
  }
}

function createDocumentRouter({ client, db, cookieOptions, storageDirectory }) {
  const router = express.Router();
  const requireCurrentUser = requireAuth(db, cookieOptions);
  const diskStorage = multer.diskStorage({
    destination(_request, _file, callback) {
      fs.mkdir(storageDirectory, { recursive: true, mode: 0o700 }, (error) => {
        if (error) {
          callback(error);
          return;
        }
        fs.chmod(storageDirectory, 0o700, (chmodError) => {
          if (chmodError) {
            callback(chmodError);
            return;
          }
          callback(null, storageDirectory);
        });
      });
    },
    filename(_request, _file, callback) {
      callback(null, randomBytes(32).toString("hex"));
    },
  });
  const upload = multer({
    storage: diskStorage,
    preservePath: true,
    limits: {
      fileSize: MAX_FILE_SIZE,
      files: 1,
      fields: 0,
      parts: 1,
      fieldNameSize: 50,
    },
  });

  router.get("/", requireCurrentUser, async (request, response, next) => {
    try {
      const documents = await listAccessibleDocuments({ db, user: request.user });
      return response.status(200).json({
        documents: documents.map(({ document, ...access }) =>
          publicDocument(document, access)),
      });
    } catch (error) {
      return next(error);
    }
  });

  router.post(
    "/",
    requireCurrentUser,
    upload.single("file"),
    async (request, response, next) => {
      let document;
      try {
        const expectedType = validateUploadFile(request.file);
        await fs.promises.chmod(request.file.path, 0o600);
        const actualMimeType = await sniffMimeType(request.file.path);
        if (actualMimeType !== expectedType.mimeType) {
          throw new DocumentUploadError(
            "The file contents do not match the filename type.",
            415,
          );
        }

        document = {
          _id: randomUUID(),
          ownerId: request.user.id,
          originalFilename: request.file.originalname,
          storageKey: path.basename(request.file.filename),
          mimeType: actualMimeType,
          fileSize: request.file.size,
          uploadedAt: new Date(),
          isPrivate: true,
        };
        const session = client.startSession();
        try {
          await session.withTransaction(async () => {
            await db.collection("documents").insertOne(document, { session });
            await appendAuditEventInTransaction({
              db,
              session,
              actorId: request.user.id,
              action: "document_upload",
              documentId: document._id,
              details: {
                mimeType: document.mimeType,
                fileSize: document.fileSize,
              },
            });
          }, {
            readConcern: { level: "snapshot" },
            writeConcern: { w: "majority" },
            readPreference: "primary",
          });
        } finally {
          await session.endSession();
        }

        return response.status(201).json({
          document: publicDocument(document, {
            accessLevel: "owner",
            canManageShares: true,
          }),
        });
      } catch (error) {
        try {
          if (document) {
            await db.collection("documents").deleteOne({
              _id: document._id,
              ownerId: request.user.id,
            });
          }
          if (request.file) {
            await removeFile(request.file.path);
          }
        } catch (cleanupError) {
          console.error("Failed to clean up an unsuccessful document upload.", cleanupError);
        }
        return next(error);
      }
    },
  );

  router.get(
    "/:id/shares",
    requireCurrentUser,
    async (request, response, next) => {
      try {
        const { document } = await authorizeDocumentAction({
          db,
          user: request.user,
          documentId: request.params.id,
          action: "list_shares",
        });
        const shares = await db.collection("document_shares")
          .find({ documentId: document._id, revokedAt: null })
          .sort({ createdAt: 1 })
          .toArray();
        const recipientIds = shares.map((share) => new ObjectId(share.recipientId));
        const recipients = recipientIds.length === 0
          ? []
          : await db.collection("users")
            .find({ _id: { $in: recipientIds } })
            .project({ name: 1, email: 1 })
            .toArray();
        const recipientById = new Map(
          recipients.map((recipient) => [recipient._id.toString(), recipient]),
        );
        return response.status(200).json({
          shares: shares.flatMap((share) => {
            const recipient = recipientById.get(share.recipientId);
            return recipient ? [{
              recipientId: share.recipientId,
              name: recipient.name,
              email: recipient.email,
              permission: share.permission,
              createdAt: share.createdAt.toISOString(),
              updatedAt: share.updatedAt.toISOString(),
            }] : [];
          }),
        });
      } catch (error) {
        return next(error);
      }
    },
  );

  router.post(
    "/:id/shares",
    requireCurrentUser,
    validateShareBody(createShareSchema),
    async (request, response, next) => {
      try {
        const { email, permission } = response.locals.validatedShare;
        const session = client.startSession();
        let recipientId;
        let now;
        let created;
        try {
          await session.withTransaction(async () => {
            const { document } = await authorizeDocumentAction({
              db,
              user: request.user,
              documentId: request.params.id,
              action: "create_share",
              session,
            });
            const recipient = await db.collection("users").findOne(
              { email },
              { projection: { _id: 1 }, session },
            );
            if (!recipient) {
              throw new DocumentAuthorizationError("Recipient not found", 404);
            }
            recipientId = recipient._id.toString();
            if (recipientId === document.ownerId) {
              throw new DocumentAuthorizationError(
                "A document cannot be shared with its owner",
                400,
              );
            }

            now = new Date();
            const filter = { documentId: document._id, recipientId };
            const existing = await db.collection("document_shares")
              .findOne(filter, { session });
            created = !existing;
            if (existing) {
              await db.collection("document_shares").updateOne(
                filter,
                {
                  $set: {
                    permission,
                    revokedAt: null,
                    updatedAt: now,
                    updatedBy: request.user.id,
                  },
                },
                { session },
              );
            } else {
              await db.collection("document_shares").insertOne({
                ...filter,
                permission,
                revokedAt: null,
                createdAt: now,
                createdBy: request.user.id,
                updatedAt: now,
                updatedBy: request.user.id,
              }, { session });
            }

            await appendAuditEventInTransaction({
              db,
              session,
              actorId: request.user.id,
              action: "document_share",
              documentId: document._id,
              details: {
                recipientId,
                permission,
                operation: existing ? "updated_or_reactivated" : "created",
              },
            });
          }, {
            readConcern: { level: "snapshot" },
            writeConcern: { w: "majority" },
            readPreference: "primary",
          });
        } finally {
          await session.endSession();
        }
        return response.status(created ? 201 : 200).json({
          share: {
            recipientId,
            email,
            permission,
            updatedAt: now.toISOString(),
          },
        });
      } catch (error) {
        return next(error);
      }
    },
  );

  router.patch(
    "/:id/shares/:recipientId",
    requireCurrentUser,
    validateShareBody(updateShareSchema),
    async (request, response, next) => {
      try {
        if (!/^[a-f\d]{24}$/i.test(request.params.recipientId)) {
          return response.status(404).json({ error: "Share not found" });
        }
        const session = client.startSession();
        const now = new Date();
        try {
          await session.withTransaction(async () => {
            const { document } = await authorizeDocumentAction({
              db,
              user: request.user,
              documentId: request.params.id,
              action: "update_share",
              session,
            });
            const filter = {
              documentId: document._id,
              recipientId: request.params.recipientId,
              revokedAt: null,
            };
            const share = await db.collection("document_shares")
              .findOne(filter, { session });
            if (!share) {
              throw new DocumentAuthorizationError("Share not found", 404);
            }
            await db.collection("document_shares").updateOne(
              filter,
              {
                $set: {
                  permission: response.locals.validatedShare.permission,
                  updatedAt: now,
                  updatedBy: request.user.id,
                },
              },
              { session },
            );
            await appendAuditEventInTransaction({
              db,
              session,
              actorId: request.user.id,
              action: "document_share",
              documentId: document._id,
              details: {
                recipientId: request.params.recipientId,
                permission: response.locals.validatedShare.permission,
                operation: "permission_changed",
              },
            });
          }, {
            readConcern: { level: "snapshot" },
            writeConcern: { w: "majority" },
            readPreference: "primary",
          });
        } finally {
          await session.endSession();
        }
        return response.status(200).json({
          share: {
            recipientId: request.params.recipientId,
            permission: response.locals.validatedShare.permission,
            updatedAt: now.toISOString(),
          },
        });
      } catch (error) {
        return next(error);
      }
    },
  );

  router.delete(
    "/:id/shares/:recipientId",
    requireCurrentUser,
    async (request, response, next) => {
      if (!/^[a-f\d]{24}$/i.test(request.params.recipientId)) {
        return response.status(404).json({ error: "Share not found" });
      }

      const session = client.startSession();
      try {
        const revokedAt = new Date();
        await session.withTransaction(async () => {
          const { document } = await authorizeDocumentAction({
            db,
            user: request.user,
            documentId: request.params.id,
            action: "revoke_share",
            session,
          });
          const shareFilter = {
            documentId: document._id,
            recipientId: request.params.recipientId,
            revokedAt: null,
          };
          const share = await db.collection("document_shares")
            .findOne(shareFilter, { session });
          if (!share) {
            throw new DocumentAuthorizationError("Share not found", 404);
          }
          const result = await db.collection("document_shares").updateOne(
            shareFilter,
            {
              $set: {
                revokedAt,
                updatedAt: revokedAt,
                updatedBy: request.user.id,
              },
            },
            { session },
          );
          if (result.matchedCount !== 1) {
            throw new DocumentAuthorizationError("Share not found", 404);
          }
          await appendAuditEventInTransaction({
            db,
            session,
            actorId: request.user.id,
            action: "document_share_revoked",
            documentId: document._id,
            details: {
              recipientId: request.params.recipientId,
              permission: share.permission,
            },
          });
        }, {
          readConcern: { level: "snapshot" },
          writeConcern: { w: "majority" },
          readPreference: "primary",
        });
        return response.status(204).end();
      } catch (error) {
        return next(error);
      } finally {
        await session.endSession();
      }
    },
  );

  router.get("/:id", requireCurrentUser, async (request, response, next) => {
    try {
      const access = await authorizeDocumentAction({
        db,
        user: request.user,
        documentId: request.params.id,
        action: "view",
      });
      return response.status(200).json({
        document: publicDocument(access.document, access),
      });
    } catch (error) {
      return next(error);
    }
  });

  router.get("/:id/view", requireCurrentUser, async (request, response, next) => {
    try {
      const { document } = await authorizeDocumentAction({
        db,
        user: request.user,
        documentId: request.params.id,
        action: "view",
      });
      await streamDocument(
        response,
        document,
        storageDirectory,
        "inline",
        next,
        () => appendAuditEvent({
          client,
          db,
          actorId: request.user.id,
          action: "document_view",
          documentId: document._id,
          details: { mimeType: document.mimeType, fileSize: document.fileSize },
        }),
      );
    } catch (error) {
      return next(error);
    }
  });

  router.get(
    "/:id/content",
    requireCurrentUser,
    async (request, response, next) => {
      try {
        const { document } = await authorizeDocumentAction({
          db,
          user: request.user,
          documentId: request.params.id,
          action: "download",
        });
        await streamDocument(
          response,
          document,
          storageDirectory,
          "attachment",
          next,
          () => appendAuditEvent({
            client,
            db,
            actorId: request.user.id,
            action: "document_download",
            documentId: document._id,
            details: { mimeType: document.mimeType, fileSize: document.fileSize },
          }),
        );
      } catch (error) {
        return next(error);
      }
    },
  );

  return router;
}

module.exports = {
  DocumentUploadError,
  MAX_FILE_SIZE,
  createDocumentRouter,
  resolveStorageDirectory,
};
