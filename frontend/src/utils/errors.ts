export const GENERIC_ERROR_MESSAGE = "Something went wrong, please try again later.";

const SENSITIVE_PATTERNS: [RegExp, string][] = [
  [/(https?:\/\/[^\s?]+)\?[^\s"']+/gi, "$1?[redacted]"],
  [/(Bearer\s+)[A-Za-z0-9._-]+/gi, "$1[redacted]"],
  [/(gsk_|sk-|b2_)[A-Za-z0-9_-]{8,}/gi, "[redacted-key]"],
  [/((?:X-Amz-Credential|X-Amz-Signature|AWSAccessKeyId|Authorization)\s*[=:]\s*)[^\s&,"']+/gi, "$1[redacted]"],
];

export function sanitizeDiagnosticString(input: string): string {
  let out = input;
  for (const [pattern, replacement] of SENSITIVE_PATTERNS) {
    out = out.replace(pattern, replacement);
  }
  return out;
}

export function extractSafeDiagnostic(error: unknown): Record<string, unknown> {
  if (!error) return { message: "Unknown error" };
  if (typeof error === "string") {
    return { message: sanitizeDiagnosticString(error) };
  }
  if (typeof error === "object") {
    const errObj = error as {
      name?: string;
      message?: string;
      code?: string;
      isAxiosError?: boolean;
      response?: { status?: number; data?: unknown };
    };
    const info: Record<string, unknown> = {};
    if (errObj.name) info.name = errObj.name;
    if (errObj.code) info.code = errObj.code;
    if (errObj.response?.status) info.status = errObj.response.status;
    if (errObj.message) info.message = sanitizeDiagnosticString(errObj.message);
    if (errObj.response?.data && typeof errObj.response.data === "object") {
      const payload = errObj.response.data as { detail?: unknown; message?: unknown };
      const detail = payload.detail ?? payload.message;
      if (typeof detail === "string") {
        info.detail = sanitizeDiagnosticString(detail);
      }
    }
    if (Object.keys(info).length > 0) return info;
  }
  return { message: sanitizeDiagnosticString(String(error)) };
}

export function logDiagnosticError(
  scope: string,
  error: unknown,
  extra?: Record<string, unknown>
): void {
  if (!import.meta.env.DEV) return;
  const diagnostic = extractSafeDiagnostic(error);
  if (extra && Object.keys(extra).length > 0) {
    console.error(`[AIdeo:${scope}]`, { ...diagnostic, ...extra });
  } else {
    console.error(`[AIdeo:${scope}]`, diagnostic);
  }
}

export function toUserErrorMessage(error?: unknown, scope?: string): string {
  if (error !== undefined) {
    logDiagnosticError(scope || "error", error);
  }
  return GENERIC_ERROR_MESSAGE;
}
