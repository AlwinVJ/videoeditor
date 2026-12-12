import { apiClient, extractApiErrorMessage } from "@/services/apiClient";
import type { JobStatusResponse, StartProcessingRequest } from "@/types/api";

export async function startVideoProcessing(
  payload: StartProcessingRequest
): Promise<JobStatusResponse> {
  try {
    const { data } = await apiClient.post<JobStatusResponse>(
      "/api/processing/start",
      payload
    );
    return data;
  } catch (err) {
    throw new Error(extractApiErrorMessage(err, "Failed to start video processing."));
  }
}

export async function getProcessingStatus(jobId: string): Promise<JobStatusResponse> {
  try {
    const { data } = await apiClient.get<JobStatusResponse>(`/api/processing/${jobId}`);
    return data;
  } catch (err) {
    throw new Error(extractApiErrorMessage(err, "Failed to fetch processing job status."));
  }
}

export async function retryProcessingUpload(jobId: string): Promise<JobStatusResponse> {
  try {
    const { data } = await apiClient.post<JobStatusResponse>(
      `/api/processing/${jobId}/retry-upload`
    );
    return data;
  } catch (err) {
    throw new Error(extractApiErrorMessage(err, "Failed to retry cloud storage upload."));
  }
}
