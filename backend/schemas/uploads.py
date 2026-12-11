from typing import Dict, Literal, Optional
from pydantic import BaseModel, Field, field_validator


ALLOWED_VIDEO_EXTENSIONS = {".mp4", ".mov", ".avi"}
ALLOWED_VIDEO_CONTENT_TYPES = {
    "video/mp4",
    "video/quicktime",
    "video/x-msvideo",
    "video/avi",
    "application/octet-stream",
}
ALLOWED_IMAGE_EXTENSIONS = {".jpg", ".jpeg", ".png"}
ALLOWED_IMAGE_CONTENT_TYPES = {
    "image/jpeg",
    "image/jpg",
    "image/png",
}


class PresignUploadRequest(BaseModel):
    filename: str = Field(..., min_length=1, max_length=255)
    content_type: str = Field(..., min_length=3, max_length=128)
    size_bytes: int = Field(..., gt=0)
    asset_kind: Literal["video", "background_image"] = Field(default="video")

    @field_validator("filename")
    @classmethod
    def validate_filename(cls, v: str) -> str:
        cleaned = v.strip().replace("\\", "/").split("/")[-1]
        if not cleaned or cleaned in {".", ".."}:
            raise ValueError("Invalid filename.")
        return cleaned


class PresignUploadResponse(BaseModel):
    upload_id: str
    video_id: str
    object_key: str
    upload_url: str
    expires_in_seconds: int
    required_headers: Dict[str, str] = Field(default_factory=dict)


class CompleteUploadRequest(BaseModel):
    upload_id: str = Field(..., min_length=4, max_length=128)
    video_id: str = Field(..., min_length=4, max_length=128)
    object_key: str = Field(..., min_length=3, max_length=512)
    filename: str = Field(..., min_length=1, max_length=255)
    content_type: str = Field(..., min_length=3, max_length=128)
    size_bytes: int = Field(..., gt=0)
    asset_kind: Literal["video", "background_image"] = Field(default="video")


class VideoMetadataSummary(BaseModel):
    width: int = 0
    height: int = 0
    fps: float = 0.0
    total_frames: int = 0
    duration: float = 0.0


class CompleteUploadResponse(BaseModel):
    video_id: str
    object_key: str
    asset_kind: Literal["video", "background_image"]
    status: str = "uploaded"
    filename: str
    size_bytes: int
    content_type: str
    preview_url: Optional[str] = None
    metadata: Optional[VideoMetadataSummary] = None
