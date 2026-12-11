import { apiClient } from "@/services/apiClient";
import type { HealthResponse } from "@/types/api";

export async function fetchBackendHealth(): Promise<HealthResponse> {
  const { data } = await apiClient.get<HealthResponse>("/api/health");
  return data;
}
