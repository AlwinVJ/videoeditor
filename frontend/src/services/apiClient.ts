import axios, { AxiosError } from "axios";

const rawBaseUrl = import.meta.env.VITE_API_BASE_URL as string | undefined;

export function getApiBaseUrl(): string {
  const cleaned = (rawBaseUrl || "").trim().replace(/\/+$/, "");
  return cleaned.endsWith("/api") ? cleaned.slice(0, -4) : cleaned;
}

export function isApiBaseConfigured(): boolean {
  const base = getApiBaseUrl();
  if (!base) return false;
  try {
    const parsed = new URL(base);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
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

export type ConnectionErrorCategory =
  | "configuration_error"
  | "connection_refused"
  | "cors_error"
  | "timeout"
  | "http_error"
  | "invalid_response"
  | "unknown";

export interface ConnectionDiagnostic {
  category: ConnectionErrorCategory;
  title: string;
  message: string;
}

async function probeReachableWithoutCors(baseUrl: string): Promise<boolean> {
  if (typeof fetch !== "function") return false;
  const ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
  const timer = ctrl ? setTimeout(() => ctrl.abort(), 1800) : null;
  try {
    await fetch(`${baseUrl}/api/health/ping`, {
      mode: "no-cors",
      signal: ctrl?.signal,
    });
    return true;
  } catch {
    return false;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export function extractApiErrorMessage(error: unknown, fallback = "Request failed"): string {
  if (axios.isAxiosError(error)) {
    const axiosErr = error as AxiosError<{ detail?: string; message?: string }>;
    if (axiosErr.code === "ECONNABORTED") {
      return "The backend server is taking longer than expected to respond (possibly waking from cold start). Please retry in a moment.";
    }
    if (!axiosErr.response) {
      const target = getApiBaseUrl();
      if (!target || !isApiBaseConfigured()) {
        return "The frontend API base URL is missing or invalid. Set VITE_API_BASE_URL in frontend/.env and restart Vite.";
      }
      return `Unable to connect to FastAPI at ${target}. Check whether the backend server is running.`;
    }
    const payload = axiosErr.response.data;
    if (payload && typeof payload === "object") {
      const serverDetail = payload.detail || payload.message;
      if (typeof serverDetail === "string" && serverDetail.trim()) {
        return serverDetail;
      }
      if (
        serverDetail &&
        typeof serverDetail === "object" &&
        "message" in serverDetail &&
        typeof (serverDetail as { message?: unknown }).message === "string"
      ) {
        return String((serverDetail as { message: string }).message);
      }
    }
    return `Backend returned HTTP error (${axiosErr.response.status}).`;
  }
  if (error instanceof Error && error.message) {
    return error.message;
  }
  return fallback;
}

export async function classifyApiConnectionError(
  error: unknown,
  baseUrl = getApiBaseUrl()
): Promise<ConnectionDiagnostic> {
  if (!baseUrl || !isApiBaseConfigured()) {
    return {
      category: "configuration_error",
      title: "Configuration Error",
      message:
        "The frontend API base URL is missing or invalid. Set VITE_API_BASE_URL (for example http://localhost:8000) in frontend/.env and restart Vite.",
    };
  }

  if (axios.isAxiosError(error)) {
    const axiosErr = error as AxiosError<{ detail?: string; message?: string }>;
    if (axiosErr.code === "ECONNABORTED") {
      return {
        category: "timeout",
        title: "Backend Timeout",
        message: `The backend at ${baseUrl} did not respond in time (possibly waking from cold start). Please retry in a moment.`,
      };
    }

    if (!axiosErr.response) {
      const serverReachable = await probeReachableWithoutCors(baseUrl);
      if (serverReachable) {
        const origin =
          typeof window !== "undefined" && window.location?.origin
            ? window.location.origin
            : "this origin";
        return {
          category: "cors_error",
          title: "CORS Policy Blocked",
          message: `Connected to FastAPI at ${baseUrl}, but the browser blocked the response due to CORS policy. Ensure FRONTEND_ORIGIN allows ${origin}.`,
        };
      }
      return {
        category: "connection_refused",
        title: "Backend Offline",
        message: `Unable to connect to FastAPI at ${baseUrl}. Check whether the backend server is running.`,
      };
    }

    const status = axiosErr.response.status;
    const payload = axiosErr.response.data;
    const serverDetail =
      payload && typeof payload === "object" ? payload.detail || payload.message : null;
    if (status === 503) {
      return {
        category: "http_error",
        title: "Backend Configuration Error",
        message: serverDetail || `Backend service unavailable (HTTP 503) at ${baseUrl}.`,
      };
    }
    return {
      category: "http_error",
      title: `Backend HTTP Error (${status})`,
      message: serverDetail || `Backend at ${baseUrl} returned HTTP ${status}.`,
    };
  }

  if (error instanceof Error && error.message) {
    if (error.message.includes("VITE_API_BASE_URL is not configured")) {
      return {
        category: "configuration_error",
        title: "Configuration Error",
        message: error.message,
      };
    }
    if (error.message.includes("Received HTML instead of JSON")) {
      return {
        category: "invalid_response",
        title: "Incorrect API URL",
        message: error.message,
      };
    }
    return {
      category: "unknown",
      title: "Backend Offline",
      message: error.message,
    };
  }

  return {
    category: "unknown",
    title: "Backend Offline",
    message: `Unable to reach the AIdeo backend at ${baseUrl}.`,
  };
}
