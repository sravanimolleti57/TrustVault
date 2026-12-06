const { ObjectId } = require("mongodb");

const SESSION_COOKIE_NAME = "trustvault.sid";

function clearSessionCookie(response, cookieOptions) {
  response.clearCookie(SESSION_COOKIE_NAME, {
    httpOnly: cookieOptions.httpOnly,
    secure: cookieOptions.secure,
    sameSite: cookieOptions.sameSite,
    path: cookieOptions.path,
  });
}

function requireAuth(db, cookieOptions) {
  return async (request, response, next) => {
    const userId = request.session && request.session.userId;
    if (typeof userId !== "string" || !/^[a-f\d]{24}$/i.test(userId)) {
      return response.status(401).json({ error: "Authentication required" });
    }

    let user;
    try {
      user = await db.collection("users").findOne(
        { _id: new ObjectId(userId) },
        { projection: { passwordHash: 0 } },
      );
    } catch (error) {
      return next(error);
    }

    if (!user || !["user", "admin"].includes(user.role)) {
      return request.session.destroy((error) => {
        if (error) {
          return next(error);
        }
        clearSessionCookie(response, cookieOptions);
        return response.status(401).json({ error: "Authentication required" });
      });
    }

    request.user = {
      id: user._id.toString(),
      name: user.name,
      email: user.email,
      role: user.role,
    };
    return next();
  };
}

function requireRole(...roles) {
  return (request, response, next) => {
    if (!request.user) {
      return response.status(401).json({ error: "Authentication required" });
    }
    if (!roles.includes(request.user.role)) {
      return response.status(403).json({ error: "Forbidden" });
    }
    return next();
  };
}

module.exports = {
  SESSION_COOKIE_NAME,
  clearSessionCookie,
  requireAuth,
  requireRole,
};
