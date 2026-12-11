from typing import Any, Dict, Optional
from pydantic import BaseModel, Field


class ErrorResponse(BaseModel):
    detail: str = Field(..., description="Human-readable error description")
    code: str = Field(default="internal_error", description="Machine-readable error code")
    request_id: Optional[str] = Field(default=None, description="Optional trace identifier")


class ServiceAvailability(BaseModel):
    storage_configured: bool
    groq_configured: bool
    pixabay_configured: bool
    ffmpeg_available: bool


class ResourceLimits(BaseModel):
    max_upload_size_mb: int
    max_concurrent_jobs: int
    presigned_url_expiry_seconds: int
    max_video_duration_seconds: float


class HealthResponse(BaseModel):
    status: str = Field(default="ok")
    app_name: str
    environment: str
    services: ServiceAvailability
    limits: ResourceLimits
    warnings: list[str] = Field(default_factory=list)
    extra: Dict[str, Any] = Field(default_factory=dict)
