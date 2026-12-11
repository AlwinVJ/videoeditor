import axios from "axios";
import { apiClient, extractApiErrorMessage } from "@/services/apiClient";
import type {
  AssetKind,
  CompleteUploadResponse,
  PresignUploadResponse,
} from "@/types/api";

function resolveContentType(file: File, assetKind: AssetKind): string {
  if (file.type && file.type.trim()) {
    return file.type;
  }
  const lower = file.name.toLowerCase();
  if (assetKind === "background_image") {
    return lower.endsWith(".png") ? "image/png" : "image/jpeg";
  }
  if (lower.endsWith(".mov")) return "video/quicktime";
  if (lower.endsWith(".avi")) return "video/x-msvideo";
  return "video/mp4";
}

export async function uploadAssetToB2(
  file: File,
  assetKind: AssetKind,
  onProgress?: (pct: number) => void
): Promise<CompleteUploadResponse> {
  const contentType = resolveContentType(file, assetKind);

  try {
    // 1. Request short-lived presigned PUT URL from FastAPI backend
    onProgress?.(2);
    const { data: presign } = await apiClient.post<PresignUploadResponse>(
      "/api/uploads/presign",
      {
        filename: file.name,
        content_type: contentType,
        size_bytes: file.size,
        asset_kind: assetKind,
      }
    );

    // 2. Upload directly to Backblaze B2 using presigned URL
    await axios.put(presign.upload_url, file, {
      headers: presign.required_headers,
      timeout: 0, // Large videos can take longer than standard API timeout
      onUploadProgress: (evt) => {
        if (evt.total && evt.total > 0) {
          const pct = Math.min(95, Math.max(5, Math.round((evt.loaded / evt.total) * 90) + 5));
          onProgress?.(pct);
        }
      },
    });

    onProgress?.(97);

    // 3. Notify backend that upload completed so it validates object metadata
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
      }
    );

    onProgress?.(100);
    return completed;
  } catch (err) {
    throw new Error(extractApiErrorMessage(err, "Failed to upload file to Backblaze B2."));
  }
}
