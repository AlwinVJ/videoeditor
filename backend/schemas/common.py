from typing import Any, Dict, List, Literal, Optional
from pydantic import BaseModel, Field


ServiceStatusLiteral = Literal[
    "connected",
    "configured",
    "authentication_failed",
    "bucket_inaccessible",
    "unavailable",
    "not_configured",
    "not_implemented",
]


class ErrorResponse(BaseModel):
    detail: str = Field(..., description="Human-readable error description")
    code: str = Field(default="internal_error", description="Machine-readable error code")
    request_id: Optional[str] = Field(default=None, description="Optional trace identifier")


class ServiceAvailability(BaseModel):
    storage_configured: bool
    groq_configured: bool
    pixabay_configured: bool
    ffmpeg_available: bool


class ServiceDiagnostic(BaseModel):
    status: ServiceStatusLiteral
    configured: bool
    connected: bool = False
    available: bool
    message: str
    version: Optional[str] = None
    details: Dict[str, Any] = Field(default_factory=dict)


class ResourceLimits(BaseModel):
    max_upload_size_mb: int
    max_upload_size_bytes: int
    max_upload_size_display: str
    max_concurrent_jobs: int
    presigned_url_expiry_seconds: int
    max_video_duration_seconds: float
    multipart_threshold_bytes: int
    multipart_part_size_bytes: int


class LimitsConfigResponse(ResourceLimits):
    allowed_video_extensions: List[str]
    allowed_image_extensions: List[str]


class HealthResponse(BaseModel):
    status: str = Field(default="ok")
    app_name: str
    environment: str
    checked_at: str
    services: ServiceAvailability
    service_details: Dict[str, ServiceDiagnostic] = Field(default_factory=dict)
    limits: ResourceLimits
    warnings: List[str] = Field(default_factory=list)
    extra: Dict[str, Any] = Field(default_factory=dict)
