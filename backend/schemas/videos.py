from typing import List, Optional
from pydantic import BaseModel, Field
from schemas.uploads import VideoMetadataSummary


class VideoDetailResponse(BaseModel):
    video_id: str
    filename: str
    download_filename: str
    content_type: str
    size_bytes: int
    storage_prefix: str
    is_processed: bool = False
    source_video_id: Optional[str] = None
    effect_applied: Optional[str] = None
    metadata: Optional[VideoMetadataSummary] = None
    preview_url: Optional[str] = None
    stream_path: Optional[str] = None
    download_path: Optional[str] = None
    preview_available: bool = True
    download_available: bool = True
    expires_in_seconds: int = 900
    created_at: str


class DownloadUrlResponse(BaseModel):
    video_id: str
    download_url: str
    download_path: Optional[str] = None
    filename: str
    content_type: str
    size_bytes: Optional[int] = None
    expires_in_seconds: int


class DeleteVideoResponse(BaseModel):
    video_id: str
    deleted: bool
    already_deleted: bool = False
    deleted_keys: List[str] = Field(default_factory=list)
    not_found_keys: List[str] = Field(default_factory=list)
    failed_keys: List[str] = Field(default_factory=list)
    deleted_video_ids: List[str] = Field(default_factory=list)
    cleaned_job_count: int = 0
    message: str


class WorkspaceResetResponse(BaseModel):
    reset: bool
    deleted_keys: List[str] = Field(default_factory=list)
    deleted_count: int = 0
    failed_keys: List[str] = Field(default_factory=list)
    aborted_multipart_count: int = 0
    cleaned_job_count: int = 0
    cleaned_video_count: int = 0
    message: str
