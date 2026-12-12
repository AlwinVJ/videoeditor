import axios from "axios";
import { apiClient, extractApiErrorMessage } from "@/services/apiClient";
import type {
  AssetKind,
  CompleteUploadResponse,
  MultipartInitResponse,
  MultipartPartInput,
  MultipartPresignPartResponse,
  PresignUploadResponse,
} from "@/types/api";

const DEFAULT_MULTIPART_THRESHOLD_BYTES = 16 * 1024 * 1024;
const DEFAULT_PART_SIZE_BYTES = 16 * 1024 * 1024;
const MAX_PART_RETRIES = 3;
const MULTIPART_CONCURRENCY = 2;

export type UploadPhase =
  | "idle"
  | "initializing"
  | "uploading"
  | "retrying"
  | "completing"
  | "completed"
  | "failed"
  | "cancelled";

export interface UploadStatusState {
  phase: UploadPhase;
  progress: number;
  completedParts: number;
  totalParts: number;
  activePart?: number;
  attempt?: number;
  message: string;
}

export class UploadCancelledError extends Error {
  constructor(message = "Upload cancelled.") {
    super(message);
    this.name = "UploadCancelledError";
  }
}

class MissingEtagCorsError extends Error {
  constructor(partNumber: number) {
    super(
      `Missing ETag header for uploaded part ${partNumber}. Ensure Backblaze B2 bucket CORS exposes 'ETag' in exposeHeaders.`
    );
    this.name = "MissingEtagCorsError";
  }
}

export interface UploadOptions {
  onProgress?: (percent: number) => void;
  onStateChange?: (state: UploadStatusState) => void;
  signal?: AbortSignal;
  multipartThresholdBytes?: number;
  partSizeBytes?: number;
}

export function resolveContentType(file: File, assetKind: AssetKind): string {
  if (file.type && file.type.trim().length > 0) {
    return file.type;
  }
  const lower = file.name.toLowerCase();
  if (assetKind === "background_image") {
    if (lower.endsWith(".png")) return "image/png";
    return "image/jpeg";
  }
  if (lower.endsWith(".mov")) return "video/quicktime";
  if (lower.endsWith(".avi")) return "video/x-msvideo";
  return "video/mp4";
}

function isCanceledError(err: unknown, signal?: AbortSignal): boolean {
  if (signal?.aborted) return true;
  if (axios.isCancel(err)) return true;
  if (
    err instanceof Error &&
    (err.name === "CanceledError" || err.name === "AbortError" || err.name === "UploadCancelledError")
  ) {
    return true;
  }
  return false;
}

function extractS3XmlField(raw: unknown, tag: string): string | null {
  if (typeof raw !== "string") return null;
  const match = raw.match(new RegExp(`<${tag}>([^<]+)</${tag}>`, "i"));
  return match ? match[1].trim() : null;
}

export function extractStorageUploadErrorMessage(error: unknown, partNumber?: number): string {
  if (error instanceof MissingEtagCorsError) {
    return error.message;
  }
  const partPrefix = partNumber ? `Part ${partNumber} upload` : "Direct upload";

  if (axios.isAxiosError(error)) {
    if (!error.response) {
      return `${partPrefix} to Backblaze B2 failed (blocked by B2 bucket CORS or network interruption). Verify Backblaze B2 bucket CORS allows 's3_put' from this origin and exposes 'ETag'.`;
    }
    const status = error.response.status;
    const code = extractS3XmlField(error.response.data, "Code");
    const msg = extractS3XmlField(error.response.data, "Message");
    if (code && msg) {
      return `${partPrefix} rejected by Backblaze B2 (${code}, HTTP ${status}): ${msg}`;
    }
    if (code) {
      return `${partPrefix} rejected by Backblaze B2 (${code}, HTTP ${status}).`;
    }
    return `${partPrefix} to Backblaze B2 failed with HTTP ${status}.`;
  }

  if (error instanceof Error && error.message) {
    return error.message;
  }
  return `${partPrefix} to Backblaze B2 failed.`;
}

function sleepWithAbort(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new UploadCancelledError());
      return;
    }
    const timer = window.setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      window.clearTimeout(timer);
      reject(new UploadCancelledError());
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

async function uploadSinglePut(
  file: File,
  assetKind: AssetKind,
  contentType: string,
  options: UploadOptions
): Promise<CompleteUploadResponse> {
  const { onProgress, onStateChange, signal } = options;

  try {
    onStateChange?.({
      phase: "initializing",
      progress: 0,
      completedParts: 0,
      totalParts: 1,
      message: "Requesting presigned Backblaze B2 upload URL...",
    });

    let presign: PresignUploadResponse;
    try {
      const { data } = await apiClient.post<PresignUploadResponse>(
        "/api/uploads/presign",
        {
          filename: file.name,
          content_type: contentType,
          size_bytes: file.size,
          asset_kind: assetKind,
        },
        { signal }
      );
      presign = data;
    } catch (err) {
      if (isCanceledError(err, signal)) throw new UploadCancelledError();
      throw new Error(extractApiErrorMessage(err, "Failed to initialize upload with backend."));
    }

    onStateChange?.({
      phase: "uploading",
      progress: 0,
      completedParts: 0,
      totalParts: 1,
      activePart: 1,
      message: "Uploading directly to Backblaze B2...",
    });

    try {
      await axios.put(presign.upload_url, file, {
        signal,
        headers: {
          "Content-Type": contentType,
          ...presign.required_headers,
        },
        onUploadProgress: (evt) => {
          if (evt.total && evt.total > 0) {
            const pct = Math.min(99, Math.round((evt.loaded / evt.total) * 100));
            onProgress?.(pct);
            onStateChange?.({
              phase: "uploading",
              progress: pct,
              completedParts: 0,
              totalParts: 1,
              activePart: 1,
              message: "Uploading directly to Backblaze B2...",
            });
          }
        },
      });
    } catch (err) {
      if (isCanceledError(err, signal)) throw new UploadCancelledError();
      throw new Error(extractStorageUploadErrorMessage(err));
    }

    onStateChange?.({
      phase: "completing",
      progress: 99,
      completedParts: 1,
      totalParts: 1,
      message: "Verifying uploaded object in Backblaze B2...",
    });

    try {
      const { data: completed } = await apiClient.post<CompleteUploadResponse>(
        "/api/uploads/complete",
        {
          upload_id: presign.upload_id,
          video_id: presign.video_id,
          object_key: presign.object_key,
          filename: file.name,
          content_type: contentType,
          size_bytes: file.size,
          asset_kind: assetKind,
        },
        { signal }
      );

      onProgress?.(100);
      onStateChange?.({
        phase: "completed",
        progress: 100,
        completedParts: 1,
        totalParts: 1,
        message: "Upload complete.",
      });
      return completed;
    } catch (err) {
      if (isCanceledError(err, signal)) throw new UploadCancelledError();
      throw new Error(extractApiErrorMessage(err, "Failed to confirm upload with backend."));
    }
  } catch (err) {
    if (err instanceof UploadCancelledError) {
      onStateChange?.({
        phase: "cancelled",
        progress: 0,
        completedParts: 0,
        totalParts: 1,
        message: "Upload cancelled.",
      });
      throw err;
    }
    const msg = err instanceof Error ? err.message : "Upload to Backblaze B2 failed.";
    onStateChange?.({
      phase: "failed",
      progress: 0,
      completedParts: 0,
      totalParts: 1,
      message: msg,
    });
    throw new Error(msg);
  }
}

async function uploadPartWithRetry(
  chunk: Blob,
  partNumber: number,
  initData: MultipartInitResponse,
  onPartProgress: (partNumber: number, loadedBytes: number) => void,
  onRetrying: (partNumber: number, attempt: number) => void,
  signal?: AbortSignal
): Promise<MultipartPartInput> {
  let lastErrorMessage = `Part ${partNumber} upload failed.`;

  for (let attempt = 1; attempt <= MAX_PART_RETRIES; attempt += 1) {
    if (signal?.aborted) {
      throw new UploadCancelledError();
    }

    let partPresign: MultipartPresignPartResponse;
    try {
      const { data } = await apiClient.post<MultipartPresignPartResponse>(
        "/api/uploads/multipart/presign-part",
        {
          object_key: initData.object_key,
          b2_upload_id: initData.b2_upload_id,
          part_number: partNumber,
        },
        { signal }
      );
      partPresign = data;
    } catch (err) {
      if (isCanceledError(err, signal)) {
        throw new UploadCancelledError();
      }
      lastErrorMessage = extractApiErrorMessage(
        err,
        `Failed to obtain presigned URL for part ${partNumber}.`
      );
      if (attempt < MAX_PART_RETRIES) {
        onRetrying(partNumber, attempt + 1);
        await sleepWithAbort(400 * attempt, signal);
        continue;
      }
      throw new Error(lastErrorMessage);
    }

    try {
      const response = await axios.put(partPresign.upload_url, chunk, {
        signal,
        headers: {
          "Content-Type": "application/octet-stream",
        },
        onUploadProgress: (evt) => {
          onPartProgress(partNumber, Math.min(chunk.size, evt.loaded || 0));
        },
      });

      onPartProgress(partNumber, chunk.size);

      const headers = (response.headers || {}) as Record<string, string | undefined>;
      const rawEtag = headers.etag || headers.ETag || "";
      const etag = String(rawEtag).trim();
      if (!etag) {
        // Missing ETag is a deterministic B2 bucket CORS ExposeHeaders configuration issue
        throw new MissingEtagCorsError(partNumber);
      }

      return { part_number: partNumber, etag };
    } catch (err) {
      if (isCanceledError(err, signal)) {
        throw new UploadCancelledError();
      }
      if (err instanceof MissingEtagCorsError) {
        throw err;
      }
      lastErrorMessage = extractStorageUploadErrorMessage(err, partNumber);
      onPartProgress(partNumber, 0);
      if (attempt < MAX_PART_RETRIES) {
        onRetrying(partNumber, attempt + 1);
        await sleepWithAbort(400 * attempt, signal);
        continue;
      }
    }
  }

  throw new Error(lastErrorMessage);
}

async function uploadMultipart(
  file: File,
  assetKind: AssetKind,
  contentType: string,
  options: UploadOptions
): Promise<CompleteUploadResponse> {
  const { onProgress, onStateChange, signal } = options;

  onStateChange?.({
    phase: "initializing",
    progress: 0,
    completedParts: 0,
    totalParts: 1,
    message: "Initializing Backblaze B2 multipart upload...",
  });

  let initData: MultipartInitResponse;
  try {
    const { data } = await apiClient.post<MultipartInitResponse>(
      "/api/uploads/multipart/init",
      {
        filename: file.name,
        content_type: contentType,
        size_bytes: file.size,
        asset_kind: assetKind,
        part_size_bytes: options.partSizeBytes,
      },
      { signal }
    );
    initData = data;
  } catch (err) {
    if (isCanceledError(err, signal)) {
      onStateChange?.({
        phase: "cancelled",
        progress: 0,
        completedParts: 0,
        totalParts: 1,
        message: "Upload cancelled.",
      });
      throw new UploadCancelledError();
    }
    const msg = extractApiErrorMessage(err, "Failed to initialize multipart upload.");
    onStateChange?.({
      phase: "failed",
      progress: 0,
      completedParts: 0,
      totalParts: 1,
      message: msg,
    });
    throw new Error(msg);
  }

  const totalParts = initData.total_parts;
  const partSize = initData.part_size_bytes;
  const loadedByPart = new Map<number, number>();
  const uploadedPartsMap = new Map<number, string>();
  let currentPercent = 0;

  const emitUploadingState = (activePart?: number, retryingAttempt?: number) => {
    let sum = 0;
    loadedByPart.forEach((v) => {
      sum += v;
    });
    currentPercent = Math.min(99, Math.round((sum / Math.max(1, file.size)) * 100));
    onProgress?.(currentPercent);
    onStateChange?.({
      phase: retryingAttempt ? "retrying" : "uploading",
      progress: currentPercent,
      completedParts: uploadedPartsMap.size,
      totalParts,
      activePart,
      attempt: retryingAttempt,
      message: retryingAttempt
        ? `Retrying part ${activePart} of ${totalParts} (attempt ${retryingAttempt}/${MAX_PART_RETRIES})...`
        : `Uploading directly to Backblaze B2 (${uploadedPartsMap.size}/${totalParts} parts)...`,
    });
  };

  emitUploadingState(1);

  let nextPartNumber = 1;
  let failure: unknown = null;

  const runWorker = async () => {
    while (true) {
      if (signal?.aborted || failure) return;
      const partNumber = nextPartNumber;
      nextPartNumber += 1;
      if (partNumber > totalParts) return;

      const start = (partNumber - 1) * partSize;
      const end = Math.min(file.size, start + partSize);
      const chunk = file.slice(start, end);

      try {
        const result = await uploadPartWithRetry(
          chunk,
          partNumber,
          initData,
          (pNum, loaded) => {
            loadedByPart.set(pNum, loaded);
            emitUploadingState(pNum);
          },
          (pNum, attemptNum) => {
            emitUploadingState(pNum, attemptNum);
          },
          signal
        );
        uploadedPartsMap.set(result.part_number, result.etag);
        emitUploadingState(partNumber);
      } catch (err) {
        if (!failure) {
          failure = err;
        }
        return;
      }
    }
  };

  try {
    const workerCount = Math.min(MULTIPART_CONCURRENCY, totalParts);
    await Promise.all(Array.from({ length: workerCount }, () => runWorker()));

    if (failure) {
      throw failure;
    }
    if (signal?.aborted) {
      throw new UploadCancelledError();
    }

    const sortedParts: MultipartPartInput[] = Array.from(uploadedPartsMap.entries())
      .map(([part_number, etag]) => ({ part_number, etag }))
      .sort((a, b) => a.part_number - b.part_number);

    onStateChange?.({
      phase: "completing",
      progress: 99,
      completedParts: sortedParts.length,
      totalParts,
      message: `Completing multipart upload (${sortedParts.length}/${totalParts} parts)...`,
    });

    try {
      const { data: completed } = await apiClient.post<CompleteUploadResponse>(
        "/api/uploads/multipart/complete",
        {
          upload_id: initData.upload_id,
          video_id: initData.video_id,
          object_key: initData.object_key,
          b2_upload_id: initData.b2_upload_id,
          filename: file.name,
          content_type: contentType,
          size_bytes: file.size,
          asset_kind: assetKind,
          parts: sortedParts,
        },
        { signal }
      );

      onProgress?.(100);
      onStateChange?.({
        phase: "completed",
        progress: 100,
        completedParts: totalParts,
        totalParts,
        message: "Upload complete.",
      });
      return completed;
    } catch (err) {
      if (isCanceledError(err, signal)) {
        throw new UploadCancelledError();
      }
      throw new Error(extractApiErrorMessage(err, "Failed to finalize multipart upload."));
    }
  } catch (err) {
    // Capture the original failure before cleaning up via multipart abort
    const isCancel = isCanceledError(err, signal);
    const preservedError = isCancel
      ? new UploadCancelledError()
      : err instanceof Error
        ? err
        : new Error("Multipart upload to Backblaze B2 failed.");

    try {
      await apiClient.post("/api/uploads/multipart/abort", {
        object_key: initData.object_key,
        b2_upload_id: initData.b2_upload_id,
      });
    } catch {
      // Never overwrite preservedError with abort cleanup failures
    }

    onStateChange?.({
      phase: isCancel ? "cancelled" : "failed",
      progress: currentPercent,
      completedParts: uploadedPartsMap.size,
      totalParts,
      message: preservedError.message,
    });

    throw preservedError;
  }
}

export async function uploadAssetToB2(
  file: File,
  assetKind: AssetKind,
  progressOrOptions?: ((percent: number) => void) | UploadOptions
): Promise<CompleteUploadResponse> {
  const options: UploadOptions =
    typeof progressOrOptions === "function"
      ? { onProgress: progressOrOptions }
      : progressOrOptions ?? {};

  const contentType = resolveContentType(file, assetKind);
  const threshold = options.multipartThresholdBytes ?? DEFAULT_MULTIPART_THRESHOLD_BYTES;

  if (assetKind === "video" && file.size > threshold) {
    return uploadMultipart(file, assetKind, contentType, {
      ...options,
      partSizeBytes: options.partSizeBytes ?? DEFAULT_PART_SIZE_BYTES,
    });
  }

  return uploadSinglePut(file, assetKind, contentType, options);
}
