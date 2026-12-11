import { apiClient, getApiBaseUrl } from "@/services/apiClient";
import type { HealthResponse, LimitsConfigResponse } from "@/types/api";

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

export function isValidLimitsResponse(data: unknown): data is LimitsConfigResponse {
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    return false;
  }
  const obj = data as Record<string, unknown>;
  return (
    typeof obj.max_upload_size_mb === "number" &&
    typeof obj.max_upload_size_bytes === "number" &&
    typeof obj.max_concurrent_jobs === "number"
  );
}

export async function fetchBackendHealth(probe = false): Promise<HealthResponse> {
  if (!getApiBaseUrl()) {
    throw new Error(
      "VITE_API_BASE_URL is not configured. Set it in frontend/.env (or Vercel Environment Variables) to connect to the FastAPI backend."
    );
  }
  const { data } = await apiClient.get<unknown>("/api/health", {
    params: probe ? { probe: true } : undefined,
  });
  if (!isValidHealthResponse(data)) {
    throw new Error(
      "Backend health endpoint returned an unexpected payload instead of valid JSON."
    );
  }
  return data;
}

export async function fetchLimitsConfig(): Promise<LimitsConfigResponse> {
  if (!getApiBaseUrl()) {
    throw new Error(
      "VITE_API_BASE_URL is not configured. Set it in frontend/.env (or Vercel Environment Variables) to connect to the FastAPI backend."
    );
  }
  const { data } = await apiClient.get<unknown>("/api/config/limits");
  if (!isValidLimitsResponse(data)) {
    throw new Error(
      "Backend limits endpoint returned an unexpected payload instead of valid JSON."
    );
  }
  return data;
}
