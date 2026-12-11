import { apiClient, getApiBaseUrl } from "@/services/apiClient";
import type { HealthResponse } from "@/types/api";

export function isValidHealthResponse(data: unknown): data is HealthResponse {
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    return false;
  }
  const obj = data as Record<string, unknown>;
  return (
    typeof obj.status === "string" &&
    obj.services !== null &&
    typeof obj.services === "object" &&
    obj.limits !== null &&
    typeof obj.limits === "object"
  );
}

export async function fetchBackendHealth(): Promise<HealthResponse> {
  if (!getApiBaseUrl()) {
    throw new Error(
      "VITE_API_BASE_URL is not configured. Set it in frontend/.env (or Vercel Environment Variables) to connect to the FastAPI backend."
    );
  }
  const { data } = await apiClient.get<unknown>("/api/health");
  if (!isValidHealthResponse(data)) {
    throw new Error(
      "Backend health endpoint returned an unexpected payload instead of valid JSON."
    );
  }
  return data;
}
