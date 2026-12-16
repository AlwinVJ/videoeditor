from datetime import datetime, timezone
import os
import re
import shutil
import subprocess
import time
from typing import Any, Dict, Optional, Tuple
import urllib.error
import urllib.parse
import urllib.request

from fastapi import APIRouter, Depends, Query

from api.dependencies import get_app_settings, get_storage_service
from config.settings import Settings
from core.audio import get_ffmpeg_executable
from schemas.common import (
    HealthResponse,
    ResourceLimits,
    ServiceAvailability,
    ServiceDiagnostic,
)
from services.storage_service import B2StorageService

router = APIRouter(tags=["health"])

_B2_PROBE_CACHE: Dict[str, Tuple[float, Dict[str, Any]]] = {}
_B2_PROBE_CACHE_TTL_SECONDS = 30.0


def _utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def _detect_ffmpeg_executable() -> Optional[str]:
    """Locate FFmpeg binary via shared core audio helper."""
    try:
        return get_ffmpeg_executable()
    except RuntimeError:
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
            connected=True,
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


def _check_b2_storage(
    settings: Settings,
    storage: B2StorageService,
    probe: bool = False,
) -> ServiceDiagnostic:
    """
    Verify Backblaze B2 configuration and connectivity without leaking secrets.
    Uses a short TTL cache during non-probe calls in non-test environments so
    frequent UI/load-balancer health checks do not issue redundant B2 API calls.
    """
    if not settings.is_b2_configured:
        missing = settings.missing_b2_fields()
        return ServiceDiagnostic(
            status="not_configured",
            configured=False,
            connected=False,
            available=False,
            message="Backblaze B2 storage is not configured. Missing environment variables: "
            + ", ".join(missing),
            details={"missing_fields": missing},
        )

    cache_key = storage._compute_fingerprint(settings)
    now = time.monotonic()
    if not probe and settings.APP_ENV != "test":
        cached = _B2_PROBE_CACHE.get(cache_key)
        if cached and (now - cached[0]) < _B2_PROBE_CACHE_TTL_SECONDS:
            return ServiceDiagnostic(**cached[1])

    diag = storage.diagnose_connectivity(live_check=True, settings_override=settings)
    diag_payload = {
        "status": diag["status"],
        "configured": diag["configured"],
        "connected": diag["connected"],
        "available": diag["available"],
        "message": diag["message"],
        "details": diag.get("details", {}),
    }
    if settings.APP_ENV != "test":
        _B2_PROBE_CACHE[cache_key] = (now, diag_payload)
    return ServiceDiagnostic(**diag_payload)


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
                connected=True,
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
        err_name = type(exc).__name__
        is_auth = err_name == "AuthenticationError" or "invalid api key" in str(exc).lower()
        return ServiceDiagnostic(
            status="authentication_failed" if is_auth else "unavailable",
            configured=True,
            connected=False,
            available=False,
            message=(
                "GROQ_API_KEY was detected, but Groq authentication failed (401 Invalid API Key)."
                if is_auth
                else f"Groq client/connectivity check failed ({err_name})."
            ),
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
                        connected=True,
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


@router.get(
    "/health/ping",
    summary="Lightweight backend liveness ping without external service checks",
)
def health_ping(settings: Settings = Depends(get_app_settings)) -> Dict[str, Any]:
    git_commit = (
        os.environ.get("RENDER_GIT_COMMIT")
        or os.environ.get("GIT_COMMIT_SHA")
        or None
    )
    return {
        "status": "ok",
        "service": settings.APP_NAME,
        "environment": settings.APP_ENV,
        "release_version": "2.0.0",
        "git_commit": git_commit,
        "checked_at": _utc_now_iso(),
    }


@router.get("/health", response_model=HealthResponse, summary="Backend and integration health check")
def health_check(
    probe: bool = Query(
        default=False,
        description="When true, perform lightweight live reachability probes against external APIs (Groq/Pixabay).",
    ),
    settings: Settings = Depends(get_app_settings),
    storage: B2StorageService = Depends(get_storage_service),
) -> HealthResponse:
    b2_diag = _check_b2_storage(settings, storage, probe=probe)
    groq_diag = _check_groq(settings, probe=probe)
    pixabay_diag = _check_pixabay(settings, probe=probe)
    ffmpeg_diag = _check_ffmpeg()

    warnings = list(settings.validate_startup_config())
    cors_issue = b2_diag.details.get("cors_issue") if isinstance(b2_diag.details, dict) else None
    if cors_issue and cors_issue not in warnings:
        warnings.append(str(cors_issue))
    for diag in (b2_diag, groq_diag, pixabay_diag, ffmpeg_diag):
        if diag.status in {"unavailable", "authentication_failed", "bucket_inaccessible"} and diag.message not in warnings:
            warnings.append(diag.message)

    return HealthResponse(
        status="ok",
        app_name=settings.APP_NAME,
        environment=settings.APP_ENV,
        checked_at=_utc_now_iso(),
        services=ServiceAvailability(
            storage_configured=settings.is_b2_configured,
            groq_configured=settings.is_groq_configured,
            pixabay_configured=settings.is_pixabay_configured,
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
