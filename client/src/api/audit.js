import { ApiError, parseApiResponse } from "./auth.js";
import { apiUrl } from "./baseUrl.js";

export async function getAuditTrail() {
  const response = await fetch(apiUrl("/api/audit"), { credentials: "include" });
  const data = await parseApiResponse(response);
  if (!response.ok) {
    throw new ApiError(
      data?.error || "The API server is unavailable. Check that it is running and configured.",
      response.status,
    );
  }
  return data;
}
