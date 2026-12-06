const bcrypt = require("bcrypt");
const { randomBytes } = require("node:crypto");
const express = require("express");
const { appendLoginAuditEvent } = require("../audit/login");
const {
  clearSessionCookie,
  requireAuth,
} = require("./middleware");
const { createLoginRateLimit } = require("./loginRateLimit");
const {
  loginSchema,
  registrationSchema,
  validateBody,
} = require("./validation");

const BCRYPT_COST = 12;
const dummyPasswordHash = bcrypt.hash(randomBytes(32).toString("hex"), BCRYPT_COST);

function regenerateSession(request) {
  return new Promise((resolve, reject) => {
    request.session.regenerate((error) => {
      if (error) {
        reject(error);
      } else {
        resolve();
      }
    });
  });
}

function saveSession(session) {
  return new Promise((resolve, reject) => {
    session.save((error) => {
      if (error) {
        reject(error);
      } else {
        resolve();
      }
    });
  });
}

function destroySession(request) {
  return new Promise((resolve, reject) => {
    if (!request.session) {
      resolve();
      return;
    }
    request.session.destroy((error) => {
      if (error) {
        reject(error);
      } else {
        resolve();
      }
    });
  });
}

function publicUser(user) {
  return {
    id: user._id.toString(),
    name: user.name,
    email: user.email,
    role: user.role,
  };
}

function createAuthRouter({ client, db, loginLimiter, cookieOptions }) {
  const router = express.Router();
  const requireCurrentUser = requireAuth(db, cookieOptions);
  const loginRateLimit = createLoginRateLimit(loginLimiter);

  router.post(
    "/register",
    validateBody(registrationSchema),
    async (request, response, next) => {
      const { name, email, password } = response.locals.validatedBody;
      const existingUser = await db.collection("users").findOne(
        { email },
        { projection: { _id: 1 } },
      );
      if (existingUser) {
        return response.status(409).json({ error: "An account with that email already exists" });
      }

      const passwordHash = await bcrypt.hash(password, BCRYPT_COST);

      try {
        const result = await db.collection("users").insertOne({
          name,
          email,
          passwordHash,
          role: "user",
          createdAt: new Date(),
        });
        return response.status(201).json({
          user: publicUser({
            _id: result.insertedId,
            name,
            email,
            role: "user",
          }),
        });
      } catch (error) {
        if (error.code === 11000) {
          return response.status(409).json({ error: "An account with that email already exists" });
        }
        return next(error);
      }
    },
  );

  router.post(
    "/login",
    loginRateLimit,
    validateBody(loginSchema),
    async (request, response, next) => {
      const { email, password } = response.locals.validatedBody;
      const user = await db.collection("users").findOne({ email });
      const passwordHash = user ? user.passwordHash : await dummyPasswordHash;
      const passwordMatches = await bcrypt.compare(password, passwordHash);

      if (!user || !passwordMatches) {
        return response.status(401).json({ error: "Invalid email or password" });
      }

      try {
        await regenerateSession(request);
        request.session.userId = user._id.toString();
        await saveSession(request.session);
        await appendLoginAuditEvent({
          client,
          db,
          actorId: user._id.toString(),
        });
      } catch (error) {
        try {
          await destroySession(request);
        } catch (cleanupError) {
          console.error("Failed to invalidate a session after login failed.", cleanupError);
        }
        return next(error);
      }

      return response.status(200).json({ user: publicUser(user) });
    },
  );

  router.get("/me", requireCurrentUser, (request, response) => {
    response.status(200).json({ user: request.user });
  });

  router.post("/logout", requireCurrentUser, async (request, response, next) => {
    try {
      await destroySession(request);
      clearSessionCookie(response, cookieOptions);
      return response.status(204).end();
    } catch (error) {
      return next(error);
    }
  });

  return router;
}

module.exports = { createAuthRouter };
