from typing import Optional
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
    expires_in_seconds: int = 900
    created_at: str


class DownloadUrlResponse(BaseModel):
    video_id: str
    download_url: str
    filename: str
    content_type: str
    expires_in_seconds: int


class DeleteVideoResponse(BaseModel):
    video_id: str
    deleted: bool
    message: str
