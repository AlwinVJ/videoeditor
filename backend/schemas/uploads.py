from typing import Dict, List, Literal, Optional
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


class MultipartInitRequest(PresignUploadRequest):
    part_size_bytes: Optional[int] = Field(
        default=None,
        ge=5 * 1024 * 1024,
        le=128 * 1024 * 1024,
        description="Optional requested part size (minimum 5 MiB for S3/B2 multipart uploads).",
    )


class MultipartInitResponse(BaseModel):
    upload_id: str
    video_id: str
    object_key: str
    b2_upload_id: str
    part_size_bytes: int
    total_parts: int
    expires_in_seconds: int


class MultipartPresignPartRequest(BaseModel):
    object_key: str = Field(..., min_length=3, max_length=512)
    b2_upload_id: str = Field(..., min_length=2, max_length=256)
    part_number: int = Field(..., ge=1, le=10000)


class MultipartPresignPartResponse(BaseModel):
    object_key: str
    b2_upload_id: str
    part_number: int
    upload_url: str
    expires_in_seconds: int


class MultipartPartInput(BaseModel):
    part_number: int = Field(..., ge=1, le=10000)
    etag: str = Field(..., min_length=1, max_length=256)


class MultipartCompleteRequest(BaseModel):
    upload_id: str = Field(..., min_length=4, max_length=128)
    video_id: str = Field(..., min_length=4, max_length=128)
    object_key: str = Field(..., min_length=3, max_length=512)
    b2_upload_id: str = Field(..., min_length=2, max_length=256)
    filename: str = Field(..., min_length=1, max_length=255)
    content_type: str = Field(..., min_length=3, max_length=128)
    size_bytes: int = Field(..., gt=0)
    asset_kind: Literal["video", "background_image"] = Field(default="video")
    parts: List[MultipartPartInput] = Field(..., min_length=1, max_length=10000)


class MultipartAbortRequest(BaseModel):
    object_key: str = Field(..., min_length=3, max_length=512)
    b2_upload_id: str = Field(..., min_length=2, max_length=256)


class MultipartAbortResponse(BaseModel):
    aborted: bool
    object_key: str
    b2_upload_id: str
