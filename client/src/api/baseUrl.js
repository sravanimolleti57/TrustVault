const configuredApiUrl = import.meta.env.VITE_API_URL?.trim();

function resolveApiOrigin(value) {
  if (!value) {
    return "";
  }

  let url;
  try {
    url = new URL(value);
  } catch {
    throw new Error("VITE_API_URL must be an absolute URL.");
  }

  if (!["http:", "https:"].includes(url.protocol) ||
    url.username || url.password ||
    !["/", "/api", "/api/"].includes(url.pathname) ||
    url.search || url.hash) {
    throw new Error("VITE_API_URL must be an API origin, optionally ending in /api.");
  }
  if (import.meta.env.PROD && url.protocol !== "https:") {
    throw new Error("VITE_API_URL must use HTTPS in production.");
  }
  return url.origin;
}

const API_ORIGIN = resolveApiOrigin(configuredApiUrl);

export function apiUrl(path) {
  if (typeof path !== "string" || !path.trim()) {
    throw new TypeError("API path must be a non-empty string.");
  }
  const normalizedPath = path.trim()
    .replace(/^\/+/, "")
    .replace(/^(?:api\/)+/i, "");
  return `${API_ORIGIN}/api/${normalizedPath}`;
}
