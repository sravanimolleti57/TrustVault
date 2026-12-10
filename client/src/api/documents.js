import { ApiError, parseApiResponse } from "./auth.js";
import { apiUrl } from "./baseUrl.js";

async function documentRequest(path, options = {}) {
  const response = await fetch(apiUrl(path), {
    ...options,
    credentials: "include",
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

export const documentsApi = {
  list: () => documentRequest("/api/documents"),
  get: (id) => documentRequest(`/api/documents/${encodeURIComponent(id)}`),
  shares: (id) => documentRequest(`/api/documents/${encodeURIComponent(id)}/shares`),
  upload: (file) => {
    const body = new FormData();
    body.append("file", file);
    return documentRequest("/api/documents", { method: "POST", body });
  },
  share: (id, body) => documentRequest(
    `/api/documents/${encodeURIComponent(id)}/shares`,
    { method: "POST", body: JSON.stringify(body), headers: { "Content-Type": "application/json" } },
  ),
  updateShare: (id, recipientId, permission) => documentRequest(
    `/api/documents/${encodeURIComponent(id)}/shares/${encodeURIComponent(recipientId)}`,
    {
      method: "PATCH",
      body: JSON.stringify({ permission }),
      headers: { "Content-Type": "application/json" },
    },
  ),
  revokeShare: (id, recipientId) => documentRequest(
    `/api/documents/${encodeURIComponent(id)}/shares/${encodeURIComponent(recipientId)}`,
    { method: "DELETE" },
  ),
  download: async (id) => {
    const response = await fetch(
      apiUrl(`/api/documents/${encodeURIComponent(id)}/content`),
      { credentials: "include" },
    );
    if (!response.ok) {
      const data = await parseApiResponse(response);
      throw new ApiError(
        data?.error || "The API server is unavailable. Check that it is running and configured.",
        response.status,
      );
    }
    return response.blob();
  },
};
