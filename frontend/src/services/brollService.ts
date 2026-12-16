import { apiClient, extractApiErrorMessage, toApiRequestError } from "@/services/apiClient";
import type {
  BrollJobStatusResponse,
  CalculatedPlacement,
  MediaTypeFilter,
  MixedMediaTimelineRequest,
  NormalizedTimelineResponse,
  StockClip,
  TranscriptSegment,
} from "@/types/api";

export async function startTranscriptionJob(videoId: string): Promise<BrollJobStatusResponse> {
  try {
    const { data } = await apiClient.post<BrollJobStatusResponse>("/api/broll/transcribe", {
      video_id: videoId,
    });
    return data;
  } catch (err) {
    throw new Error(extractApiErrorMessage(err, "Failed to start transcription."));
  }
}

export async function getBrollJobStatus(jobId: string): Promise<BrollJobStatusResponse> {
  try {
    const { data } = await apiClient.get<BrollJobStatusResponse>(`/api/broll/${jobId}`);
    return data;
  } catch (err) {
    throw toApiRequestError(err, "Something went wrong, please try again later.");
  }
}

export async function generateKeywords(
  transcript: TranscriptSegment[]
): Promise<string[]> {
  try {
    const { data } = await apiClient.post<{ keywords: string[] }>("/api/broll/keywords", {
      transcript,
    });
    return data.keywords;
  } catch (err) {
    throw new Error(extractApiErrorMessage(err, "Keyword generation failed."));
  }
}

export async function searchSuggestedStock(params: {
  keywords: string[];
  transcript?: TranscriptSegment[] | null;
  video_duration: number;
  max_results?: number;
  media_type?: MediaTypeFilter;
}): Promise<StockClip[]> {
  try {
    const { data } = await apiClient.post<{ clips: StockClip[]; total: number }>(
      "/api/broll/stock/suggested",
      params
    );
    return data.clips;
  } catch (err) {
    throw new Error(extractApiErrorMessage(err, "Suggested stock search failed."));
  }
}

export async function searchManualStock(params: {
  query: string;
  transcript?: TranscriptSegment[] | null;
  video_duration: number;
  per_page?: number;
  page?: number;
  media_type?: MediaTypeFilter;
}): Promise<StockClip[]> {
  try {
    const { data } = await apiClient.post<{ clips: StockClip[]; total: number }>(
      "/api/broll/stock/manual",
      params
    );
    return data.clips;
  } catch (err) {
    throw new Error(extractApiErrorMessage(err, "Manual stock search failed."));
  }
}

export async function searchStockMedia(params: {
  query: string;
  media_type?: MediaTypeFilter;
  page?: number;
  per_page?: number;
  video_duration?: number;
}): Promise<StockClip[]> {
  try {
    const { data } = await apiClient.get<{ clips: StockClip[]; total: number }>(
      "/api/broll/search",
      { params }
    );
    return data.clips;
  } catch (err) {
    throw new Error(extractApiErrorMessage(err, "Stock media search failed."));
  }
}

export async function calculatePlacements(params: {
  clips: StockClip[];
  transcript?: TranscriptSegment[] | null;
  video_duration: number;
}): Promise<CalculatedPlacement[]> {
  try {
    const { data } = await apiClient.post<{ placements: CalculatedPlacement[] }>(
      "/api/broll/placements/calculate",
      params
    );
    return data.placements;
  } catch (err) {
    throw new Error(extractApiErrorMessage(err, "Failed to calculate timeline placements."));
  }
}

export async function startBrollCompose(params: {
  video_id: string;
  placements: { clip: StockClip; start: number; end: number }[];
}): Promise<BrollJobStatusResponse> {
  try {
    const { data } = await apiClient.post<BrollJobStatusResponse>(
      "/api/broll/compose",
      params
    );
    return data;
  } catch (err) {
    throw new Error(extractApiErrorMessage(err, "Failed to start B-roll rendering."));
  }
}

export async function retryBrollUpload(jobId: string): Promise<BrollJobStatusResponse> {
  try {
    const { data } = await apiClient.post<BrollJobStatusResponse>(
      `/api/broll/${jobId}/retry-upload`
    );
    return data;
  } catch (err) {
    throw new Error(extractApiErrorMessage(err, "Failed to retry B-roll cloud upload."));
  }
}

export async function validateMixedMediaTimeline(
  payload: MixedMediaTimelineRequest
): Promise<NormalizedTimelineResponse> {
  try {
    const { data } = await apiClient.post<NormalizedTimelineResponse>(
      "/api/broll/timeline",
      payload
    );
    return data;
  } catch (err) {
    throw new Error(extractApiErrorMessage(err, "Timeline validation failed."));
  }
}

export async function startMixedMediaProcess(
  payload: MixedMediaTimelineRequest
): Promise<BrollJobStatusResponse> {
  try {
    const { data } = await apiClient.post<BrollJobStatusResponse>(
      "/api/broll/process",
      payload
    );
    return data;
  } catch (err) {
    throw new Error(extractApiErrorMessage(err, "Failed to start mixed-media rendering."));
  }
}
