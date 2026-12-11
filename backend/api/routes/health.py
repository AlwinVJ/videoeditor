from datetime import datetime, timezone
import os
import re
import shutil
import subprocess
from typing import Optional
import urllib.error
import urllib.parse
import urllib.request

from botocore.exceptions import BotoCoreError, ClientError
from fastapi import APIRouter, Depends, Query

from api.dependencies import get_app_settings, get_storage_service
from config.settings import Settings
from schemas.common import (
    HealthResponse,
    ResourceLimits,
    ServiceAvailability,
    ServiceDiagnostic,
)
from services.storage_service import B2StorageService, StorageConfigurationError

router = APIRouter(tags=["health"])


def _utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def _detect_ffmpeg_executable() -> Optional[str]:
    """Locate FFmpeg binary via PATH first, falling back to imageio-ffmpeg."""
    system_ffmpeg = shutil.which("ffmpeg")
    if system_ffmpeg:
        return system_ffmpeg
    try:
        import imageio_ffmpeg

        exe = imageio_ffmpeg.get_ffmpeg_exe()
        if exe and os.path.exists(exe):
            return exe
    except Exception:
        pass
    return None


def _check_ffmpeg() -> ServiceDiagnostic:
    """Verify FFmpeg binary existence and execute `-version` to confirm readiness."""
    exe = _detect_ffmpeg_executable()
    if not exe or not os.path.exists(exe):
        return ServiceDiagnostic(
            status="unavailable",
            configured=False,
            available=False,
            message="FFmpeg binary was not found on PATH or in imageio-ffmpeg.",
        )

    try:
        proc = subprocess.run(
            [exe, "-version"],
            capture_output=True,
            text=True,
            timeout=5,
            check=False,
        )
        output = (proc.stdout or proc.stderr or "").strip()
        if proc.returncode != 0:
            return ServiceDiagnostic(
                status="unavailable",
                configured=True,
                available=False,
                message=f"FFmpeg executable exited with status {proc.returncode}.",
            )
        first_line = output.splitlines()[0] if output else "ffmpeg"
        match = re.search(r"ffmpeg\s+version\s+([^\s]+)", first_line, re.IGNORECASE)
        version = match.group(1) if match else first_line[:48]
        return ServiceDiagnostic(
            status="connected",
            configured=True,
            available=True,
            version=version,
            message=f"FFmpeg ready ({version}).",
            details={"source": "system" if shutil.which("ffmpeg") == exe else "imageio-ffmpeg"},
        )
    except Exception as exc:
        return ServiceDiagnostic(
            status="unavailable",
            configured=True,
            available=False,
            message=f"Failed to execute FFmpeg check: {type(exc).__name__}",
        )


def _check_b2_storage(settings: Settings, storage: B2StorageService) -> ServiceDiagnostic:
    """Verify Backblaze B2 configuration and bucket accessibility without leaking secrets."""
    missing = settings.missing_b2_fields()
    if missing:
        return ServiceDiagnostic(
            status="not_configured",
            configured=False,
            available=False,
            message=f"Missing Backblaze B2 configuration: {', '.join(missing)}.",
            details={"missing_fields": missing},
        )

    try:
        storage.client.head_bucket(Bucket=settings.B2_BUCKET_NAME)
        return ServiceDiagnostic(
            status="connected",
            configured=True,
            available=True,
            message="Backblaze B2 bucket is reachable and credentials authenticated.",
            details={
                "bucket": settings.B2_BUCKET_NAME,
                "region": settings.B2_REGION,
            },
        )
    except StorageConfigurationError as exc:
        return ServiceDiagnostic(
            status="not_configured",
            configured=False,
            available=False,
            message=str(exc),
        )
    except ClientError as exc:
        code = exc.response.get("Error", {}).get("Code", "ClientError")
        return ServiceDiagnostic(
            status="unavailable",
            configured=True,
            available=False,
            message=f"Backblaze B2 bucket check failed ({code}). Verify bucket name, permissions, and endpoint.",
            details={"error_code": str(code)},
        )
    except BotoCoreError as exc:
        return ServiceDiagnostic(
            status="unavailable",
            configured=True,
            available=False,
            message=f"Backblaze B2 network/client error ({type(exc).__name__}).",
        )
    except Exception as exc:
        return ServiceDiagnostic(
            status="unavailable",
            configured=True,
            available=False,
            message=f"Backblaze B2 connectivity check failed ({type(exc).__name__}).",
        )


def _check_groq(settings: Settings, probe: bool = False) -> ServiceDiagnostic:
    """Verify Groq API key and SDK client initialization; optionally probe lightweight model list."""
    if not settings.is_groq_configured:
        return ServiceDiagnostic(
            status="not_configured",
            configured=False,
            available=False,
            message="GROQ_API_KEY is not configured.",
        )

    try:
        from groq import Groq

        client = Groq(api_key=settings.GROQ_API_KEY, timeout=4.0)
        if probe and settings.APP_ENV != "test":
            client.models.list()
            return ServiceDiagnostic(
                status="connected",
                configured=True,
                available=True,
                message="Groq API authenticated and reachable.",
            )
        return ServiceDiagnostic(
            status="configured",
            configured=True,
            available=True,
            message="GROQ_API_KEY configured and Groq client initialized.",
        )
    except Exception as exc:
        return ServiceDiagnostic(
            status="unavailable",
            configured=True,
            available=False,
            message=f"Groq client/connectivity check failed ({type(exc).__name__}).",
        )


def _check_pixabay(settings: Settings, probe: bool = False) -> ServiceDiagnostic:
    """Verify Pixabay stock-search configuration and optional lightweight endpoint reachability."""
    if not settings.is_pixabay_configured:
        return ServiceDiagnostic(
            status="not_configured",
            configured=False,
            available=False,
            message="PIXABAY_API_KEY is not configured.",
        )

    if probe and settings.APP_ENV != "test":
        query = urllib.parse.urlencode(
            {"key": settings.PIXABAY_API_KEY, "q": "nature", "per_page": 3}
        )
        req = urllib.request.Request(
            f"https://pixabay.com/api/videos/?{query}",
            headers={"User-Agent": "AIdeo-HealthCheck/1.0"},
        )
        try:
            with urllib.request.urlopen(req, timeout=4) as resp:
                if resp.status == 200:
                    return ServiceDiagnostic(
                        status="connected",
                        configured=True,
                        available=True,
                        message="Pixabay Video API key verified and reachable.",
                    )
                return ServiceDiagnostic(
                    status="unavailable",
                    configured=True,
                    available=False,
                    message=f"Pixabay API returned HTTP {resp.status}.",
                )
        except urllib.error.HTTPError as exc:
            return ServiceDiagnostic(
                status="unavailable",
                configured=True,
                available=False,
                message=f"Pixabay API rejected request (HTTP {exc.code}). Verify PIXABAY_API_KEY.",
            )
        except Exception as exc:
            return ServiceDiagnostic(
                status="unavailable",
                configured=True,
                available=False,
                message=f"Pixabay API unreachable ({type(exc).__name__}).",
            )

    return ServiceDiagnostic(
        status="configured",
        configured=True,
        available=True,
        message="PIXABAY_API_KEY configured for Pixabay Video API.",
    )


def build_resource_limits(settings: Settings) -> ResourceLimits:
    return ResourceLimits(
        max_upload_size_mb=settings.MAX_UPLOAD_SIZE_MB,
        max_upload_size_bytes=settings.max_upload_size_bytes,
        max_upload_size_display=settings.max_upload_size_display,
        max_concurrent_jobs=settings.MAX_CONCURRENT_JOBS,
        presigned_url_expiry_seconds=settings.PRESIGNED_URL_EXPIRY_SECONDS,
        max_video_duration_seconds=settings.MAX_VIDEO_DURATION_SECONDS,
        multipart_threshold_bytes=settings.multipart_threshold_bytes,
        multipart_part_size_bytes=settings.multipart_part_size_bytes,
    )


@router.get("/health", response_model=HealthResponse, summary="Backend and integration health check")
def health_check(
    probe: bool = Query(
        default=False,
        description="When true, perform lightweight live reachability probes against external APIs (Groq/Pixabay).",
    ),
    settings: Settings = Depends(get_app_settings),
    storage: B2StorageService = Depends(get_storage_service),
) -> HealthResponse:
    b2_diag = _check_b2_storage(settings, storage)
    groq_diag = _check_groq(settings, probe=probe)
    pixabay_diag = _check_pixabay(settings, probe=probe)
    ffmpeg_diag = _check_ffmpeg()

    warnings = list(settings.validate_startup_config())
    for diag in (b2_diag, groq_diag, pixabay_diag, ffmpeg_diag):
        if diag.status == "unavailable" and diag.message not in warnings:
            warnings.append(diag.message)

    return HealthResponse(
        status="ok",
        app_name=settings.APP_NAME,
        environment=settings.APP_ENV,
        checked_at=_utc_now_iso(),
        services=ServiceAvailability(
            storage_configured=settings.is_b2_configured and b2_diag.available,
            groq_configured=settings.is_groq_configured and groq_diag.available,
            pixabay_configured=settings.is_pixabay_configured and pixabay_diag.available,
            ffmpeg_available=ffmpeg_diag.available,
        ),
        service_details={
            "storage": b2_diag,
            "groq": groq_diag,
            "pixabay": pixabay_diag,
            "ffmpeg": ffmpeg_diag,
        },
        limits=build_resource_limits(settings),
        warnings=warnings,
    )
