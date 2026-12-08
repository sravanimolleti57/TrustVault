import { ApiError, parseApiResponse } from "./auth.js";

export async function getAuditTrail() {
  const response = await fetch("/api/audit", { credentials: "include" });
  const data = await parseApiResponse(response);
  if (!response.ok) {
    throw new ApiError(
      data?.error || "The API server is unavailable. Check that it is running and configured.",
      response.status,
    );
  }
  return data;
}
