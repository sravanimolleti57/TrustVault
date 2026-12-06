const path = require("node:path");
require("dotenv").config({ path: path.resolve(__dirname, "../../.env") });

const createApp = require("./app");

const port = Number(process.env.PORT) || 3000;
const server = createApp().listen(port, () => {
  console.log(`TrustVault API listening on http://127.0.0.1:${port}`);
});

function shutdown() {
  server.close((error) => {
    if (error) {
      console.error("Failed to close the HTTP server cleanly.", error);
      process.exitCode = 1;
    }
  });
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
