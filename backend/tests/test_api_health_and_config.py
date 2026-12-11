import os
import pytest

from config.settings import Settings
from core.config import get_secret, mask_secret


def test_health_endpoint(test_context):
    client = test_context["client"]
    resp = client.get("/api/health")
    assert resp.status_code == 200
    body = resp.json()
    assert body["status"] == "ok"
    assert body["app_name"] == "AIdeo API"
    assert body["services"]["storage_configured"] is True
    assert body["services"]["ffmpeg_available"] is True
    assert "max_upload_size_mb" in body["limits"]


def test_production_wildcard_cors_rejected():
    s = Settings(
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
    s = Settings(APP_ENV="production", FRONTEND_ORIGIN="https://aideo.vercel.app")
    with pytest.raises(RuntimeError, match="Invalid production configuration"):
        s.validate_startup_config()


def test_core_config_env_lookup_and_masking(monkeypatch):
    monkeypatch.setenv("AIDEO_TEST_SECRET", "gsk_1234567890abcdef")
    assert get_secret("AIDEO_TEST_SECRET") == "gsk_1234567890abcdef"
    masked = mask_secret("gsk_1234567890abcdef")
    assert masked.startswith("gsk_")
    assert masked.endswith("cdef")
    assert "1234567890ab" not in masked
