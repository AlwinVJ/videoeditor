import {
  apiClient,
  classifyApiConnectionError,
  getApiBaseUrl,
  isApiBaseConfigured,
  type ConnectionDiagnostic,
} from "@/services/apiClient";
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
  if (!isApiBaseConfigured()) {
    throw new Error(
      "VITE_API_BASE_URL is not configured or invalid. Set VITE_API_BASE_URL=http://localhost:8000 in frontend/.env (or Vercel Environment Variables) and restart Vite."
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
  if (!isApiBaseConfigured()) {
    throw new Error(
      "VITE_API_BASE_URL is not configured or invalid. Set VITE_API_BASE_URL=http://localhost:8000 in frontend/.env (or Vercel Environment Variables) and restart Vite."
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

export async function diagnoseBackendConnectionError(
  error: unknown
): Promise<ConnectionDiagnostic> {
  return classifyApiConnectionError(error, getApiBaseUrl());
}
