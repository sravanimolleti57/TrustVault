import { apiUrl } from "./baseUrl.js";

export class ApiError extends Error {
  constructor(message, status) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
}

export async function parseApiResponse(response) {
  if (response.status === 204) {
    return null;
  }

  const text = await response.text();
  if (!text.trim()) {
    if (response.ok) {
      throw new ApiError("The server returned an empty response.", response.status);
    }
    return null;
  }

  try {
    return JSON.parse(text);
  } catch {
    if (response.ok) {
      throw new ApiError("The server returned an invalid response.", response.status);
    }
    return null;
  }
}

async function request(path, { method = "GET", body } = {}) {
  const headers = {};
  if (body !== undefined) {
    headers["Content-Type"] = "application/json";
  }

  const response = await fetch(apiUrl(path), {
    method,
    headers,
    credentials: "include",
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await parseApiResponse(response);

  if (!response.ok) {
    throw new ApiError(
      data?.error || "The API server is unavailable. Check that it is running and configured.",
      response.status,
    );
  }
  return data;
}

export const authApi = {
  register: (body) => request("/api/auth/register", { method: "POST", body }),
  login: (body) => request("/api/auth/login", { method: "POST", body }),
  me: () => request("/api/auth/me"),
  logout: () => request("/api/auth/logout", { method: "POST" }),
};
