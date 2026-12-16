export interface VideoMetadata {
  width: number;
  height: number;
  fps: number;
  total_frames: number;
  duration: number;
}

export type ServiceStatus =
  | "connected"
  | "configured"
  | "authentication_failed"
  | "bucket_inaccessible"
  | "unavailable"
  | "not_configured"
  | "not_implemented";

export interface ServiceDiagnostic {
  status: ServiceStatus;
  configured: boolean;
  connected?: boolean;
  available: boolean;
  message: string;
  version?: string | null;
  details?: Record<string, unknown>;
}

export interface ResourceLimits {
  max_upload_size_mb: number;
  max_upload_size_bytes?: number;
  max_upload_size_display?: string;
  max_concurrent_jobs: number;
  presigned_url_expiry_seconds: number;
  max_video_duration_seconds: number;
  multipart_threshold_bytes?: number;
  multipart_part_size_bytes?: number;
}

export interface LimitsConfigResponse extends ResourceLimits {
  max_upload_size_bytes: number;
  max_upload_size_display: string;
  multipart_threshold_bytes: number;
  multipart_part_size_bytes: number;
  allowed_video_extensions: string[];
  allowed_image_extensions: string[];
}

export interface HealthResponse {
  status: string;
  app_name: string;
  environment: string;
  checked_at?: string;
  services: {
    storage_configured: boolean;
    groq_configured: boolean;
    pixabay_configured: boolean;
    ffmpeg_available: boolean;
  };
  service_details?: Record<string, ServiceDiagnostic>;
  limits: ResourceLimits;
  warnings: string[];
}

export type AssetKind = "video" | "background_image";

export interface PresignUploadRequest {
  filename: string;
  content_type: string;
  size_bytes: number;
  asset_kind: AssetKind;
}

export interface PresignUploadResponse {
  upload_id: string;
  video_id: string;
  object_key: string;
  upload_url: string;
  expires_in_seconds: number;
  required_headers: Record<string, string>;
}

export interface CompleteUploadRequest {
  upload_id: string;
  video_id: string;
  object_key: string;
  filename: string;
  content_type: string;
  size_bytes: number;
  asset_kind: AssetKind;
}

export interface CompleteUploadResponse {
  video_id: string;
  object_key: string;
  asset_kind: AssetKind;
  status: string;
  filename: string;
  size_bytes: number;
  content_type: string;
  preview_url: string | null;
  metadata: VideoMetadata | null;
}

export interface MultipartInitResponse {
  upload_id: string;
  video_id: string;
  object_key: string;
  b2_upload_id: string;
  part_size_bytes: number;
  total_parts: number;
  expires_in_seconds: number;
}

export interface MultipartPresignPartResponse {
  object_key: string;
  b2_upload_id: string;
  part_number: number;
  upload_url: string;
  expires_in_seconds: number;
}

export interface MultipartPartInput {
  part_number: number;
  etag: string;
}

export type JobStatus = "queued" | "processing" | "completed" | "failed";
export type EffectType = "blur" | "replace" | "white" | "none";
export type BlurLevel = "light" | "medium" | "strong";

export interface StartProcessingRequest {
  video_id: string;
  effect: EffectType;
  blur_level: BlurLevel;
  blur_strength?: number | null;
  background_image_key?: string | null;
}

export interface JobStatusResponse {
  job_id: string;
  job_type: string;
  status: JobStatus;
  stage?: string | null;
  progress: number;
  message: string;
  video_id: string | null;
  output_video_id: string | null;
  error: string | null;
  upload_retryable?: boolean;
  effect?: string | null;
  blur_level?: string | null;
  blur_strength?: number | null;
  background_image_key?: string | null;
  interrupted?: boolean;
  can_retry_from_source?: boolean;
  rendering_completed?: boolean;
  output_persisted?: boolean;
  preview_available?: boolean;
  download_available?: boolean;
  delivery_error?: string | null;
  created_at: string;
  updated_at: string;
}

export interface VideoDetailResponse {
  video_id: string;
  filename: string;
  download_filename: string;
  content_type: string;
  size_bytes: number;
  storage_prefix: string;
  is_processed: boolean;
  source_video_id: string | null;
  effect_applied: string | null;
  metadata: VideoMetadata | null;
  preview_url: string | null;
  stream_path?: string | null;
  download_path?: string | null;
  preview_available?: boolean;
  download_available?: boolean;
  expires_in_seconds: number;
  created_at: string;
}

export interface DownloadUrlResponse {
  video_id: string;
  download_url: string;
  download_path?: string | null;
  filename: string;
  content_type: string;
  size_bytes?: number | null;
  expires_in_seconds: number;
}

export interface DeleteVideoResponse {
  video_id: string;
  deleted: boolean;
  already_deleted?: boolean;
  deleted_keys?: string[];
  not_found_keys?: string[];
  failed_keys?: string[];
  deleted_video_ids?: string[];
  cleaned_job_count?: number;
  message: string;
}

export interface WorkspaceResetResponse {
  reset: boolean;
  deleted_keys: string[];
  deleted_count: number;
  failed_keys: string[];
  aborted_multipart_count: number;
  cleaned_job_count: number;
  cleaned_video_count: number;
  message: string;
}

export interface TranscriptSegment {
  start: number;
  end: number;
  text: string;
}

export interface TimelinePlacementPreview {
  segment_index: number;
  start: number;
  end: number;
  duration: number;
  text: string;
  left_pct: number;
  width_pct: number;
}

export type MediaTypeFilter = "all" | "video" | "image";
export type SegmentType =
  | "original_video"
  | "stock_video"
  | "stock_image"
  | "intro_card"
  | "thank_you_card";
export type FitMode = "cover" | "contain";
export type TransitionType = "none" | "fade";

export interface StockClip {
  id: number | string;
  media_type?: "video" | "image";
  tags: string;
  duration: number;
  duration_formatted: string;
  width: number;
  height: number;
  resolution: string;
  orientation?: string | null;
  thumbnail_url: string;
  preview_url: string;
  download_url: string;
  page_url: string;
  user: string;
  provider?: string;
  attribution?: string | null;
  keyword: string;
  source_type: "suggested" | "manual";
  suggested_placement?: TimelinePlacementPreview | null;
}

export interface TimelineSegment {
  segment_id: string;
  segment_type: SegmentType;
  order: number;
  source_asset_id?: string | null;
  source_url?: string | null;
  thumbnail_url?: string | null;
  title?: string | null;
  subtitle?: string | null;
  start_time: number;
  duration: number;
  timeline_start?: number;
  timeline_end?: number;
  width?: number | null;
  height?: number | null;
  aspect_ratio?: string | null;
  fit_mode: FitMode;
  transition: TransitionType;
  provider?: string | null;
  attribution?: string | null;
  keyword?: string | null;
  background_color?: string;
}

export interface TitleCardConfig {
  enabled: boolean;
  title: string;
  subtitle: string;
  duration: number;
  image_url?: string | null;
  image_id?: string | null;
  thumbnail_url?: string | null;
  fit_mode: FitMode;
  background_color: string;
  attribution?: string | null;
  transition?: TransitionType;
}

export interface MixedMediaTimelineRequest {
  video_id: string;
  segments: TimelineSegment[];
  intro?: TitleCardConfig | null;
  outro?: TitleCardConfig | null;
  preserve_original_audio?: boolean;
}

export interface NormalizedTimelineResponse {
  video_id: string;
  segments: TimelineSegment[];
  total_duration: number;
  segment_count: number;
}

export interface CalculatedPlacement {
  clip: StockClip;
  start: number;
  end: number;
  duration: number;
  segment_index: number;
  text: string;
  match?: Record<string, unknown> | null;
}

export interface BrollJobStatusResponse {
  job_id: string;
  job_type: string;
  status: JobStatus;
  stage?: string | null;
  progress: number;
  message: string;
  video_id: string | null;
  segments: TranscriptSegment[] | null;
  output_video_id: string | null;
  error: string | null;
  upload_retryable?: boolean;
  interrupted?: boolean;
  can_retry_from_source?: boolean;
  rendering_completed?: boolean;
  output_persisted?: boolean;
  preview_available?: boolean;
  download_available?: boolean;
  delivery_error?: string | null;
  created_at: string;
  updated_at: string;
}
