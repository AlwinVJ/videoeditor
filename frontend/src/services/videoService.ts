import { apiClient, extractApiErrorMessage, getApiBaseUrl, toApiRequestError } from "@/services/apiClient";
import type {
  DeleteVideoResponse,
  DownloadUrlResponse,
  VideoDetailResponse,
  WorkspaceResetResponse,
} from "@/types/api";

export function getVideoStreamUrl(videoId: string, cacheBust = false): string {
  const base = getApiBaseUrl();
  const path = `${base}/api/videos/${encodeURIComponent(videoId)}/stream`;
  return cacheBust ? `${path}?t=${Date.now()}` : path;
}

export function classifyMediaError(code?: number | null): {
  code: number | null;
  kind: "aborted" | "network" | "decode" | "unsupported" | "unknown";
  userMessage: string;
} {
  switch (code) {
    case 1:
      return {
        code: 1,
        kind: "aborted",
        userMessage: "Video loading was interrupted. Try refreshing the stream link.",
      };
    case 2:
      return {
        code: 2,
        kind: "network",
        userMessage: "Network interruption prevented video streaming. Try refreshing the stream link.",
      };
    case 3:
      return {
        code: 3,
        kind: "decode",
        userMessage: "Video stream could not be decoded cleanly. Try refreshing the video link or downloading.",
      };
    case 4:
      return {
        code: 4,
        kind: "unsupported",
        userMessage: "Video preview is currently unavailable. Try refreshing the video link.",
      };
    default:
      return {
        code: code ?? null,
        kind: "unknown",
        userMessage: "Video preview is currently unavailable. Try refreshing the video link.",
      };
  }
}

export async function getVideoDetail(videoId: string): Promise<VideoDetailResponse> {
  try {
    const { data } = await apiClient.get<VideoDetailResponse>(`/api/videos/${videoId}`);
    return data;
  } catch (err) {
    throw new Error(extractApiErrorMessage(err, "Failed to load video details."));
  }
}

export async function getVideoDownloadUrl(videoId: string): Promise<DownloadUrlResponse> {
  try {
    const { data } = await apiClient.get<DownloadUrlResponse>(
      `/api/videos/${videoId}/download`
    );
    return data;
  } catch (err) {
    throw new Error(extractApiErrorMessage(err, "Failed to generate download URL."));
  }
}

export async function deleteStoredVideo(
  videoId: string,
  backgroundVideoId?: string | null
): Promise<DeleteVideoResponse> {
  try {
    const { data } = await apiClient.delete<DeleteVideoResponse>(`/api/videos/${videoId}`, {
      params: backgroundVideoId ? { background_video_id: backgroundVideoId } : undefined,
    });
    return data;
  } catch (err) {
    throw new Error(extractApiErrorMessage(err, "Failed to delete stored video."));
  }
}

export async function resetCloudWorkspace(): Promise<WorkspaceResetResponse> {
  try {
    const { data } = await apiClient.post<WorkspaceResetResponse>("/api/workspace/reset");
    if (!data || data.reset !== true) {
      throw toApiRequestError(new Error("Workspace reset was incomplete."), "Something went wrong, please try again later.");
    }
    return data;
  } catch (err) {
    throw toApiRequestError(err, "Something went wrong, please try again later.");
  }
}

export function triggerFileDownload(url: string, filename: string): void {
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.rel = "noopener noreferrer";
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}
