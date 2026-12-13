import {
  apiClient,
  classifyApiConnectionError,
  getApiBaseUrl,
  isApiBaseConfigured,
  type ConnectionDiagnostic,
} from "@/services/apiClient";
import { GENERIC_ERROR_MESSAGE, logDiagnosticError } from "@/utils/errors";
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
    logDiagnosticError("healthService", "VITE_API_BASE_URL is missing or invalid.");
    throw new Error(GENERIC_ERROR_MESSAGE);
  }
  const { data } = await apiClient.get<unknown>("/api/health", {
    params: probe ? { probe: true } : undefined,
  });
  if (!isValidHealthResponse(data)) {
    logDiagnosticError("healthService", "Invalid health payload structure.");
    throw new Error(GENERIC_ERROR_MESSAGE);
  }
  return data;
}

export async function fetchLimitsConfig(): Promise<LimitsConfigResponse> {
  if (!isApiBaseConfigured()) {
    logDiagnosticError("healthService", "VITE_API_BASE_URL is missing or invalid.");
    throw new Error(GENERIC_ERROR_MESSAGE);
  }
  const { data } = await apiClient.get<unknown>("/api/config/limits");
  if (!isValidLimitsResponse(data)) {
    logDiagnosticError("healthService", "Invalid limits payload structure.");
    throw new Error(GENERIC_ERROR_MESSAGE);
  }
  return data;
}

export async function diagnoseBackendConnectionError(
  error: unknown
): Promise<ConnectionDiagnostic> {
  return classifyApiConnectionError(error, getApiBaseUrl());
}
