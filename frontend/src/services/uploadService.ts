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

export class UploadCancelledError extends Error {
  constructor(message = "Upload cancelled.") {
    super(message);
    this.name = "UploadCancelledError";
  }
}

export interface UploadOptions {
  onProgress?: (percent: number) => void;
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
  if (err instanceof Error && (err.name === "CanceledError" || err.name === "AbortError" || err.name === "UploadCancelledError")) {
    return true;
  }
  return false;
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
  const { onProgress, signal } = options;

  try {
    const { data: presign } = await apiClient.post<PresignUploadResponse>(
      "/api/uploads/presign",
      {
        filename: file.name,
        content_type: contentType,
        size_bytes: file.size,
        asset_kind: assetKind,
      },
      { signal }
    );

    await axios.put(presign.upload_url, file, {
      signal,
      headers: {
        "Content-Type": contentType,
        ...presign.required_headers,
      },
      onUploadProgress: (evt) => {
        if (onProgress && evt.total && evt.total > 0) {
          const pct = Math.min(99, Math.round((evt.loaded / evt.total) * 100));
          onProgress(pct);
        }
      },
    });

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
    return completed;
  } catch (err) {
    if (isCanceledError(err, signal)) {
      throw new UploadCancelledError();
    }
    throw new Error(extractApiErrorMessage(err, "Upload to Backblaze B2 failed."));
  }
}

async function uploadPartWithRetry(
  chunk: Blob,
  partNumber: number,
  initData: MultipartInitResponse,
  onPartProgress: (partNumber: number, loadedBytes: number) => void,
  signal?: AbortSignal
): Promise<MultipartPartInput> {
  let lastError: unknown = null;

  for (let attempt = 1; attempt <= MAX_PART_RETRIES; attempt += 1) {
    if (signal?.aborted) {
      throw new UploadCancelledError();
    }
    try {
      const { data: partPresign } = await apiClient.post<MultipartPresignPartResponse>(
        "/api/uploads/multipart/presign-part",
        {
          object_key: initData.object_key,
          b2_upload_id: initData.b2_upload_id,
          part_number: partNumber,
        },
        { signal }
      );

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
        throw new Error(
          `Missing ETag header for uploaded part ${partNumber}. Ensure Backblaze B2 bucket CORS exposes 'ETag' in exposeHeaders.`
        );
      }

      return { part_number: partNumber, etag };
    } catch (err) {
      if (isCanceledError(err, signal)) {
        throw new UploadCancelledError();
      }
      lastError = err;
      onPartProgress(partNumber, 0);
      if (attempt < MAX_PART_RETRIES) {
        await sleepWithAbort(400 * attempt, signal);
      }
    }
  }

  throw lastError instanceof Error
    ? lastError
    : new Error(extractApiErrorMessage(lastError, `Part ${partNumber} upload failed.`));
}

async function uploadMultipart(
  file: File,
  assetKind: AssetKind,
  contentType: string,
  options: UploadOptions
): Promise<CompleteUploadResponse> {
  const { onProgress, signal } = options;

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
      throw new UploadCancelledError();
    }
    throw new Error(extractApiErrorMessage(err, "Failed to initialize multipart upload."));
  }

  const totalParts = initData.total_parts;
  const partSize = initData.part_size_bytes;
  const loadedByPart = new Map<number, number>();
  const uploadedParts: MultipartPartInput[] = [];

  const updateAggregateProgress = (partNumber: number, loadedBytes: number) => {
    loadedByPart.set(partNumber, loadedBytes);
    if (!onProgress) return;
    let sum = 0;
    loadedByPart.forEach((v) => {
      sum += v;
    });
    const pct = Math.min(99, Math.round((sum / Math.max(1, file.size)) * 100));
    onProgress(pct);
  };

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
          updateAggregateProgress,
          signal
        );
        uploadedParts.push(result);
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

    uploadedParts.sort((a, b) => a.part_number - b.part_number);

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
        parts: uploadedParts,
      },
      { signal }
    );

    onProgress?.(100);
    return completed;
  } catch (err) {
    // Best-effort abort so abandoned parts do not remain in Backblaze B2
    try {
      await apiClient.post("/api/uploads/multipart/abort", {
        object_key: initData.object_key,
        b2_upload_id: initData.b2_upload_id,
      });
    } catch {
      // Ignore abort cleanup error and surface original reason
    }

    if (isCanceledError(err, signal)) {
      throw new UploadCancelledError();
    }
    throw new Error(extractApiErrorMessage(err, "Multipart upload to Backblaze B2 failed."));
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
