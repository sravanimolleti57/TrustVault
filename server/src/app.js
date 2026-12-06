const express = require("express");
const helmet = require("helmet");

function createApp() {
  const app = express();

  app.disable("x-powered-by");
  app.use(helmet());
  app.use(express.json({ limit: "16kb" }));

  app.get("/api/health", (_request, response) => {
    response.status(200).json({ status: "ok" });
  });

  app.use((_request, response) => {
    response.status(404).json({ error: "Not found" });
  });

  app.use((error, _request, response, next) => {
    console.error(error);
    if (response.headersSent) {
      return next(error);
    }
    return response.status(500).json({ error: "Internal server error" });
  });

  return app;
}

module.exports = createApp;
