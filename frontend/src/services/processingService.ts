import { apiClient, toApiRequestError } from "@/services/apiClient";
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
    throw toApiRequestError(err, "Something went wrong, please try again later.");
  }
}

export async function getProcessingStatus(jobId: string): Promise<JobStatusResponse> {
  try {
    const { data } = await apiClient.get<JobStatusResponse>(`/api/processing/${jobId}`);
    return data;
  } catch (err) {
    throw toApiRequestError(err, "Something went wrong, please try again later.");
  }
}

export async function getLatestProcessingJobForVideo(
  videoId: string
): Promise<JobStatusResponse | null> {
  try {
    const { data } = await apiClient.get<JobStatusResponse>(
      `/api/processing/video/${videoId}/latest`
    );
    return data;
  } catch (err) {
    const wrapped = toApiRequestError(err, "Something went wrong, please try again later.");
    if (wrapped.status === 404) {
      return null;
    }
    throw wrapped;
  }
}

export async function retryProcessingFromSource(jobId: string): Promise<JobStatusResponse> {
  try {
    const { data } = await apiClient.post<JobStatusResponse>(`/api/processing/${jobId}/retry`);
    return data;
  } catch (err) {
    throw toApiRequestError(err, "Something went wrong, please try again later.");
  }
}

export async function retryProcessingUpload(jobId: string): Promise<JobStatusResponse> {
  try {
    const { data } = await apiClient.post<JobStatusResponse>(
      `/api/processing/${jobId}/retry-upload`
    );
    return data;
  } catch (err) {
    throw toApiRequestError(err, "Something went wrong, please try again later.");
  }
}
