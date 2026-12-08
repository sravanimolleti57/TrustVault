import { ApiError } from "./auth.js";

async function documentRequest(path, options = {}) {
  const response = await fetch(path, {
    ...options,
    credentials: "include",
  });
  const data = await response.json();
  if (!response.ok) {
    throw new ApiError(data?.error || "The request could not be completed.", response.status);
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
      const data = await response.json();
      throw new ApiError(
        data?.error || "The document could not be downloaded.",
        response.status,
      );
    }
    return response.blob();
  },
};
