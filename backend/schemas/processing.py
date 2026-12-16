from enum import Enum
from typing import Optional
from pydantic import BaseModel, Field


class JobStatus(str, Enum):
    QUEUED = "queued"
    PROCESSING = "processing"
    COMPLETED = "completed"
    FAILED = "failed"


class EffectType(str, Enum):
    BLUR = "blur"
    REPLACE = "replace"
    WHITE = "white"
    NONE = "none"


class BlurLevel(str, Enum):
    LIGHT = "light"
    MEDIUM = "medium"
    STRONG = "strong"


BLUR_STRENGTH_MAP = {
    BlurLevel.LIGHT: 21,
    BlurLevel.MEDIUM: 51,
    BlurLevel.STRONG: 101,
}


class StartProcessingRequest(BaseModel):
    video_id: str = Field(..., min_length=4, max_length=128)
    effect: EffectType = Field(default=EffectType.BLUR)
    blur_level: BlurLevel = Field(default=BlurLevel.MEDIUM)
    blur_strength: Optional[int] = Field(default=None, ge=5, le=151)
    background_image_key: Optional[str] = Field(default=None, max_length=512)


class JobStatusResponse(BaseModel):
    job_id: str
    job_type: str = Field(default="video_effect")
    status: JobStatus
    stage: Optional[str] = None
    progress: int = Field(default=0, ge=0, le=100)
    message: str
    video_id: Optional[str] = None
    output_video_id: Optional[str] = None
    error: Optional[str] = None
    upload_retryable: bool = False
    effect: Optional[str] = None
    blur_level: Optional[str] = None
    blur_strength: Optional[int] = None
    background_image_key: Optional[str] = None
    interrupted: bool = False
    can_retry_from_source: bool = False
    rendering_completed: bool = False
    output_persisted: bool = False
    preview_available: bool = False
    download_available: bool = False
    delivery_error: Optional[str] = None
    created_at: str
    updated_at: str
