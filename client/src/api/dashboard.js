import { ApiError, parseApiResponse } from "./auth.js";
import { apiUrl } from "./baseUrl.js";

async function getDashboard(path) {
  const response = await fetch(apiUrl(path), { credentials: "include" });
  const data = await parseApiResponse(response);
  if (!response.ok) {
    throw new ApiError(
      data?.error || "The API server is unavailable. Check that it is running and configured.",
      response.status,
    );
  }
  return data;
}

export const dashboardApi = {
  get: () => getDashboard("/api/dashboard"),
  getAdmin: () => getDashboard("/api/admin/dashboard"),
};
