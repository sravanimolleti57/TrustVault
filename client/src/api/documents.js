import { ApiError, parseApiResponse } from "./auth.js";

async function documentRequest(path, options = {}) {
  const response = await fetch(path, {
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
  upload: (file) => {
    const body = new FormData();
    body.append("file", file);
    return documentRequest("/api/documents", { method: "POST", body });
  },
  download: async (id) => {
    const response = await fetch(
      `/api/documents/${encodeURIComponent(id)}/content`,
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
