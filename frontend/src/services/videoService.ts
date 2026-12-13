import { apiClient, extractApiErrorMessage } from "@/services/apiClient";
import type { DeleteVideoResponse, DownloadUrlResponse, VideoDetailResponse } from "@/types/api";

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

export function triggerFileDownload(url: string, filename: string): void {
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.rel = "noopener noreferrer";
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}
