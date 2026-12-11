import os
from fastapi import APIRouter, Depends
import imageio_ffmpeg as ffmpeg

from api.dependencies import get_app_settings
from config.settings import Settings
from schemas.common import HealthResponse, ResourceLimits, ServiceAvailability

router = APIRouter(tags=["Health"])


def _check_ffmpeg() -> bool:
    try:
        exe = ffmpeg.get_ffmpeg_exe()
        return bool(exe and os.path.exists(exe))
    except Exception:
        return False


@router.get("/health", response_model=HealthResponse, summary="Service health check")
def health_check(settings: Settings = Depends(get_app_settings)) -> HealthResponse:
    """Return service health, configuration readiness, and resource limits without exposing secrets."""
    warnings = settings.validate_startup_config() if settings.APP_ENV != "production" else []
    return HealthResponse(
        status="ok",
        app_name=settings.APP_NAME,
        environment=settings.APP_ENV,
        services=ServiceAvailability(
            storage_configured=settings.is_b2_configured,
            groq_configured=settings.is_groq_configured,
            pixabay_configured=settings.is_pixabay_configured,
            ffmpeg_available=_check_ffmpeg(),
        ),
        limits=ResourceLimits(
            max_upload_size_mb=settings.MAX_UPLOAD_SIZE_MB,
            max_concurrent_jobs=settings.MAX_CONCURRENT_JOBS,
            presigned_url_expiry_seconds=settings.PRESIGNED_URL_EXPIRY_SECONDS,
            max_video_duration_seconds=settings.MAX_VIDEO_DURATION_SECONDS,
        ),
        warnings=warnings,
    )
