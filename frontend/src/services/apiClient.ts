import axios, { AxiosError } from "axios";
import { GENERIC_ERROR_MESSAGE, logDiagnosticError } from "@/utils/errors";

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
  timeout: 45000, // Accommodates cold start wake-up
  headers: {
    "Content-Type": "application/json",
  },
});

// Guard against SPA HTML fallbacks masquerading as 200 OK JSON responses and centralize API diagnostics
apiClient.interceptors.response.use(
  (response) => {
    const contentType = String(response.headers?.["content-type"] || "").toLowerCase();
    const isHtmlPayload =
      contentType.includes("text/html") ||
      (typeof response.data === "string" && response.data.trimStart().startsWith("<"));

    if (isHtmlPayload) {
      const err = new Error("Received HTML instead of JSON from API endpoint.");
      logDiagnosticError("apiClient:html-fallback", err);
      return Promise.reject(err);
    }
    return response;
  },
  (error) => {
    if (!axios.isCancel(error)) {
      logDiagnosticError("apiClient", error);
    }
    return Promise.reject(error);
  }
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

export class ApiRequestError extends Error {
  status?: number;
  code?: string;
  isNetworkError: boolean;
  isTimeout: boolean;

  constructor(
    message: string,
    opts?: { status?: number; code?: string; isNetworkError?: boolean; isTimeout?: boolean }
  ) {
    super(message);
    this.name = "ApiRequestError";
    this.status = opts?.status;
    this.code = opts?.code;
    this.isNetworkError = Boolean(opts?.isNetworkError);
    this.isTimeout = Boolean(opts?.isTimeout);
  }
}

export function toApiRequestError(error: unknown, fallback = GENERIC_ERROR_MESSAGE): ApiRequestError {
  logDiagnosticError("api", error);
  if (error instanceof ApiRequestError) {
    return error;
  }
  if (axios.isAxiosError(error)) {
    const status = error.response?.status;
    const isTimeout = error.code === "ECONNABORTED" || error.code === "ETIMEDOUT";
    const isNetworkError = !error.response;
    return new ApiRequestError(fallback, {
      status,
      code: error.code,
      isNetworkError,
      isTimeout,
    });
  }
  const navigatorOffline = typeof navigator !== "undefined" && navigator.onLine === false;
  return new ApiRequestError(fallback, { isNetworkError: navigatorOffline });
}

export function isTransientConnectionError(error: unknown): boolean {
  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    return true;
  }
  if (error instanceof ApiRequestError) {
    if (error.isNetworkError || error.isTimeout) return true;
    if (typeof error.status === "number" && [408, 429, 502, 503, 504].includes(error.status)) {
      return true;
    }
    return false;
  }
  if (axios.isAxiosError(error)) {
    if (!error.response || error.code === "ECONNABORTED") return true;
    if (error.response && [408, 429, 502, 503, 504].includes(error.response.status)) {
      return true;
    }
  }
  return false;
}

export function extractApiErrorMessage(
  error: unknown,
  _fallback = GENERIC_ERROR_MESSAGE
): string {
  logDiagnosticError("api", error);
  return GENERIC_ERROR_MESSAGE;
}

export async function classifyApiConnectionError(
  error: unknown,
  baseUrl = getApiBaseUrl()
): Promise<ConnectionDiagnostic> {
  logDiagnosticError("connectivity", error);

  if (!baseUrl || !isApiBaseConfigured()) {
    return {
      category: "configuration_error",
      title: "Configuration Error",
      message: GENERIC_ERROR_MESSAGE,
    };
  }

  if (axios.isAxiosError(error)) {
    const axiosErr = error as AxiosError<{ detail?: string; message?: string }>;
    if (axiosErr.code === "ECONNABORTED") {
      return {
        category: "timeout",
        title: "Backend Timeout",
        message: GENERIC_ERROR_MESSAGE,
      };
    }

    if (!axiosErr.response) {
      const serverReachable = await probeReachableWithoutCors(baseUrl);
      if (serverReachable) {
        return {
          category: "cors_error",
          title: "CORS Policy Blocked",
          message: GENERIC_ERROR_MESSAGE,
        };
      }
      return {
        category: "connection_refused",
        title: "Backend Offline",
        message: GENERIC_ERROR_MESSAGE,
      };
    }

    const status = axiosErr.response.status;
    if (status === 503) {
      return {
        category: "http_error",
        title: "Backend Configuration Error",
        message: GENERIC_ERROR_MESSAGE,
      };
    }
    return {
      category: "http_error",
      title: `Backend HTTP Error (${status})`,
      message: GENERIC_ERROR_MESSAGE,
    };
  }

  if (error instanceof Error && error.message) {
    if (error.message.includes("VITE_API_BASE_URL")) {
      return {
        category: "configuration_error",
        title: "Configuration Error",
        message: GENERIC_ERROR_MESSAGE,
      };
    }
    if (error.message.includes("Received HTML instead of JSON")) {
      return {
        category: "invalid_response",
        title: "Incorrect API URL",
        message: GENERIC_ERROR_MESSAGE,
      };
    }
  }

  return {
    category: "unknown",
    title: "Backend Offline",
    message: GENERIC_ERROR_MESSAGE,
  };
}
