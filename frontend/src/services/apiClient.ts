import axios, { AxiosError } from "axios";

const rawBaseUrl = import.meta.env.VITE_API_BASE_URL as string | undefined;

export function getApiBaseUrl(): string {
  const cleaned = (rawBaseUrl || "").trim().replace(/\/+$/, "");
  return cleaned.endsWith("/api") ? cleaned.slice(0, -4) : cleaned;
}

export function isApiBaseConfigured(): boolean {
  const base = getApiBaseUrl();
  return base.startsWith("http://") || base.startsWith("https://");
}

export const apiClient = axios.create({
  baseURL: getApiBaseUrl(),
  timeout: 45000, // Accommodates Render free-tier cold start wake-up
  headers: {
    "Content-Type": "application/json",
  },
});

// Guard against SPA HTML fallbacks masquerading as 200 OK JSON responses
apiClient.interceptors.response.use(
  (response) => {
    const contentType = String(response.headers?.["content-type"] || "").toLowerCase();
    const isHtmlPayload =
      contentType.includes("text/html") ||
      (typeof response.data === "string" && response.data.trimStart().startsWith("<"));

    if (isHtmlPayload) {
      return Promise.reject(
        new Error(
          "Received HTML instead of JSON from API endpoint. Verify VITE_API_BASE_URL points to your FastAPI backend rather than the frontend SPA host."
        )
      );
    }
    return response;
  },
  (error) => Promise.reject(error)
);

export function extractApiErrorMessage(error: unknown, fallback = "Request failed"): string {
  if (axios.isAxiosError(error)) {
    const axiosErr = error as AxiosError<{ detail?: string; message?: string }>;
    if (axiosErr.code === "ECONNABORTED") {
      return "The backend server is taking longer than expected to respond (possibly waking from cold start). Please retry in a moment.";
    }
    if (!axiosErr.response) {
      const target = getApiBaseUrl();
      if (!target) {
        return "VITE_API_BASE_URL is not configured. Set it in frontend/.env and restart Vite.";
      }
      return `Unable to reach the AIdeo backend API at ${target}. Verify the backend server is running and CORS allows this origin.`;
    }
    const payload = axiosErr.response.data;
    if (payload && typeof payload === "object") {
      const serverDetail = payload.detail || payload.message;
      if (serverDetail) {
        return serverDetail;
      }
    }
    return `Server error (${axiosErr.response.status})`;
  }
  if (error instanceof Error && error.message) {
    return error.message;
  }
  return fallback;
}
