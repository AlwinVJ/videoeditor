import { apiClient, extractApiErrorMessage } from "@/services/apiClient";
import type { DownloadUrlResponse, VideoDetailResponse } from "@/types/api";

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

export async function deleteStoredVideo(videoId: string): Promise<void> {
  try {
    await apiClient.delete(`/api/videos/${videoId}`);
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
