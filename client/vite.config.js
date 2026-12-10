import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

const apiUrl = process.env.VITE_API_URL?.trim();
if (process.env.VERCEL && !apiUrl) {
  throw new Error("Set VITE_API_URL in the Vercel project environment before deploying.");
}
if (apiUrl) {
  let parsedApiUrl;
  try {
    parsedApiUrl = new URL(apiUrl);
  } catch {
    throw new Error("VITE_API_URL must be an absolute HTTPS API URL.");
  }
  if (parsedApiUrl.protocol !== "https:" ||
    !["/", "/api", "/api/"].includes(parsedApiUrl.pathname) ||
    parsedApiUrl.username || parsedApiUrl.password ||
    parsedApiUrl.search || parsedApiUrl.hash) {
    throw new Error("VITE_API_URL must be an HTTPS API URL, optionally ending in /api.");
  }
}

export default defineConfig({
  plugins: [react()],
  server: {
    proxy: {
      "/api": "http://127.0.0.1:3000",
    },
  },
});
