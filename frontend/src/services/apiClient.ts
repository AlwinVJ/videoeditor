import axios, { AxiosError } from "axios";

const rawBaseUrl = import.meta.env.VITE_API_BASE_URL as string | undefined;

export function getApiBaseUrl(): string {
  const configured = (rawBaseUrl || "").trim().replace(/\/+$/, "");
  if (!configured) {
    return "";
  }
  return configured;
}

export const apiClient = axios.create({
  baseURL: getApiBaseUrl(),
  timeout: 45000, // Accommodates Render free-tier cold start wake-up
  headers: {
    "Content-Type": "application/json",
  },
});

export function extractApiErrorMessage(error: unknown, fallback = "Request failed"): string {
  if (axios.isAxiosError(error)) {
    const axiosErr = error as AxiosError<{ detail?: string; message?: string }>;
    if (axiosErr.code === "ECONNABORTED") {
      return "The backend server is taking longer than expected to respond (possibly waking from cold start). Please retry in a moment.";
    }
    if (!axiosErr.response) {
      return "Unable to reach the AIdeo backend API. Verify VITE_API_BASE_URL and ensure the backend server is running.";
    }
    const serverDetail = axiosErr.response.data?.detail || axiosErr.response.data?.message;
    if (serverDetail) {
      return serverDetail;
    }
    return `Server error (${axiosErr.response.status})`;
  }
  if (error instanceof Error && error.message) {
    return error.message;
  }
  return fallback;
}
