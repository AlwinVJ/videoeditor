import os
import pytest

from botocore.exceptions import ClientError

from api.dependencies import get_app_settings, get_storage_service
from config.settings import Settings
from core.config import get_secret, mask_secret


def test_health_endpoint(test_context):
    client = test_context["client"]
    resp = client.get("/api/health")
    assert resp.status_code == 200
    body = resp.json()
    assert body["status"] == "ok"
    assert body["app_name"] == "AIdeo API"
    assert "checked_at" in body
    assert body["services"]["storage_configured"] is True
    assert body["services"]["ffmpeg_available"] is True
    assert body["limits"]["max_upload_size_mb"] == 1024
    assert body["limits"]["max_upload_size_bytes"] == 1073741824
    assert body["limits"]["max_upload_size_display"] == "1 GB"
    details = body["service_details"]
    assert details["storage"]["status"] == "connected"
    assert details["groq"]["status"] == "configured"
    assert details["pixabay"]["status"] == "configured"
    assert details["ffmpeg"]["status"] == "connected"
    assert details["ffmpeg"]["version"]


def test_config_limits_endpoint(test_context):
    client = test_context["client"]
    resp = client.get("/api/config/limits")
    assert resp.status_code == 200
    data = resp.json()
    assert data["max_upload_size_mb"] == 1024
    assert data["max_upload_size_bytes"] == 1073741824
    assert data["max_upload_size_display"] == "1 GB"
    assert data["multipart_threshold_bytes"] == 16 * 1024 * 1024
    assert data["multipart_part_size_bytes"] == 16 * 1024 * 1024
    assert ".mp4" in data["allowed_video_extensions"]
    assert ".png" in data["allowed_image_extensions"]


def test_health_reports_missing_env_and_b2_failure_without_exposing_secrets(test_context):
    client = test_context["client"]
    app = client.app
    storage = test_context["storage"]

    # Case 1: Missing Groq & Pixabay keys, bucket inaccessible (403 Access Denied)
    broken_settings = Settings(
        _env_file=None,
        APP_ENV="test",
        FRONTEND_ORIGIN="http://localhost:5173",
        B2_ENDPOINT_URL="https://s3.us-west-004.backblazeb2.com",
        B2_REGION="us-west-004",
        B2_BUCKET_NAME="aideo-test-bucket",
        B2_ACCESS_KEY_ID="secret_key_id_never_leak",
        B2_SECRET_ACCESS_KEY="super_secret_app_key_never_leak",
        GROQ_API_KEY=None,
        PIXABAY_API_KEY=None,
    )
    storage.client.head_bucket.side_effect = ClientError(
        {"Error": {"Code": "403", "Message": "Access Denied"}},
        "HeadBucket",
    )
    app.dependency_overrides[get_app_settings] = lambda: broken_settings
    resp = client.get("/api/health")
    assert resp.status_code == 200
    body = resp.json()
    raw_text = resp.text
    assert "super_secret_app_key_never_leak" not in raw_text
    assert "secret_key_id_never_leak" not in raw_text
    assert body["service_details"]["storage"]["status"] == "bucket_inaccessible"
    assert body["service_details"]["storage"]["configured"] is True
    assert body["service_details"]["storage"]["connected"] is False
    assert body["service_details"]["groq"]["status"] == "not_configured"
    assert body["service_details"]["pixabay"]["status"] == "not_configured"
    assert body["services"]["storage_configured"] is True


def test_cors_allows_configured_origin(test_context):
    client = test_context["client"]
    resp = client.options(
        "/api/config/limits",
        headers={
            "Origin": "http://localhost:5173",
            "Access-Control-Request-Method": "GET",
        },
    )
    assert resp.status_code == 200
    assert resp.headers.get("access-control-allow-origin") == "http://localhost:5173"


def test_production_wildcard_cors_rejected():
    s = Settings(
        _env_file=None,
        APP_ENV="production",
        FRONTEND_ORIGIN="*",
        B2_ENDPOINT_URL="https://s3.us-west-004.backblazeb2.com",
        B2_REGION="us-west-004",
        B2_BUCKET_NAME="bkt",
        B2_ACCESS_KEY_ID="kid",
        B2_SECRET_ACCESS_KEY="sec",
    )
    with pytest.raises(ValueError, match="Wildcard"):
        _ = s.cors_origins


def test_production_missing_b2_raises_on_startup():
    s = Settings(_env_file=None, APP_ENV="production", FRONTEND_ORIGIN="https://aideo.vercel.app")
    with pytest.raises(RuntimeError, match="Invalid production configuration"):
        s.validate_startup_config()


def test_core_config_env_lookup_and_masking(monkeypatch):
    monkeypatch.setenv("AIDEO_TEST_SECRET", "gsk_1234567890abcdef")
    assert get_secret("AIDEO_TEST_SECRET") == "gsk_1234567890abcdef"
    masked = mask_secret("gsk_1234567890abcdef")
    assert masked.startswith("gsk_")
    assert masked.endswith("cdef")
    assert "1234567890ab" not in masked
