const { randomBytes, randomUUID } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const express = require("express");
const multer = require("multer");
const { appendAuditEvent } = require("./audit/events");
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
const DOCUMENT_ID_PATTERN =
  /^[a-f\d]{8}-[a-f\d]{4}-4[a-f\d]{3}-[89ab][a-f\d]{3}-[a-f\d]{12}$/i;

class DocumentUploadError extends Error {
  constructor(message, status) {
    super(message);
    this.name = "DocumentUploadError";
    this.status = status;
  }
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

function publicDocument(document) {
  return {
    id: document._id,
    ownerId: document.ownerId,
    originalFilename: document.originalFilename,
    mimeType: document.mimeType,
    fileSize: document.fileSize,
    uploadedAt: document.uploadedAt.toISOString(),
    isPrivate: true,
  };
}

function removeFile(filePath) {
  return fs.promises.unlink(filePath).catch((error) => {
    if (error.code !== "ENOENT") {
      throw error;
    }
  });
}

function contentDisposition(filename) {
  const encoded = encodeURIComponent(filename).replace(
    /['()*]/g,
    (character) => `%${character.charCodeAt(0).toString(16).toUpperCase()}`,
  );
  return `attachment; filename="download"; filename*=UTF-8''${encoded}`;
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
      const documents = await db.collection("documents")
        .find({ ownerId: request.user.id })
        .sort({ uploadedAt: -1 })
        .toArray();
      return response.status(200).json({
        documents: documents.map(publicDocument),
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
        await db.collection("documents").insertOne(document);
        await appendAuditEvent({
          client,
          db,
          actorId: request.user.id,
          action: "document_upload",
          documentId: document._id,
          details: {
            mimeType: document.mimeType,
            fileSize: document.fileSize,
          },
        });

        return response.status(201).json({ document: publicDocument(document) });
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

  router.get("/:id", requireCurrentUser, async (request, response, next) => {
    if (!DOCUMENT_ID_PATTERN.test(request.params.id)) {
      return response.status(404).json({ error: "Document not found" });
    }
    try {
      const document = await db.collection("documents").findOne({
        _id: request.params.id,
        ownerId: request.user.id,
      });
      if (!document) {
        return response.status(404).json({ error: "Document not found" });
      }
      return response.status(200).json({ document: publicDocument(document) });
    } catch (error) {
      return next(error);
    }
  });

  router.get(
    "/:id/content",
    requireCurrentUser,
    async (request, response, next) => {
      if (!DOCUMENT_ID_PATTERN.test(request.params.id)) {
        return response.status(404).json({ error: "Document not found" });
      }
      try {
        const document = await db.collection("documents").findOne({
          _id: request.params.id,
          ownerId: request.user.id,
        });
        if (!document) {
          return response.status(404).json({ error: "Document not found" });
        }
        if (!/^[a-f\d]{64}$/.test(document.storageKey)) {
          throw new Error("Stored document key is invalid");
        }

        response.set({
          "Cache-Control": "private, no-store, max-age=0",
          "Content-Disposition": contentDisposition(document.originalFilename),
          "Content-Length": String(document.fileSize),
          "Content-Type": document.mimeType,
          "X-Content-Type-Options": "nosniff",
        });
        const stream = fs.createReadStream(
          path.join(storageDirectory, document.storageKey),
        );
        stream.once("error", (error) => {
          if (response.headersSent) {
            response.destroy(error);
          } else {
            next(error);
          }
        });
        stream.pipe(response);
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
