const { RateLimiterRes } = require("rate-limiter-flexible");

function createLoginRateLimit(limiter) {
  return async (request, response, next) => {
    try {
      await limiter.consume(request.ip);
      return next();
    } catch (error) {
      if (error instanceof RateLimiterRes) {
        response.set("Retry-After", String(Math.max(1, Math.ceil(error.msBeforeNext / 1000))));
        return response.status(429).json({ error: "Too many login attempts" });
      }
      return next(error);
    }
  };
}

module.exports = { createLoginRateLimit };
