import os
import pytest

from botocore.exceptions import ClientError

from api.dependencies import get_app_settings, get_storage_service
from config.settings import Settings
from core.config import get_secret, mask_secret


def test_health_ping_endpoint_fast_liveness(test_context):
    client = test_context["client"]
    resp = client.get("/api/health/ping")
    assert resp.status_code == 200
    body = resp.json()
    assert body["status"] == "ok"
    assert body["service"] == "AIdeo API"
    assert body["release_version"] == "2.0.0"
    assert "git_commit" in body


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


def test_env_precedence_placeholders_and_dynamic_reload(tmp_path, monkeypatch):
    import config.settings as settings_mod

    root_env = tmp_path / "root.env"
    backend_env = tmp_path / "backend.env"
    root_env.write_text(
        "B2_BUCKET_NAME=root-bucket\nGROQ_API_KEY=gsk_from_root\n",
        encoding="utf-8",
    )
    # Initial state: backend/.env missing
    monkeypatch.setattr(settings_mod, "ROOT_DIR", tmp_path)
    monkeypatch.setattr(settings_mod, "BACKEND_DIR", tmp_path / "backend_sub")
    (tmp_path / "backend_sub").mkdir()
    backend_env = tmp_path / "backend_sub" / ".env"

    monkeypatch.setattr(
        settings_mod,
        "_resolve_env_files",
        lambda: (str(root_env), str(backend_env)),
    )
    settings_mod.clear_settings_cache()
    monkeypatch.delenv("B2_BUCKET_NAME", raising=False)
    monkeypatch.delenv("B2_ENDPOINT_URL", raising=False)
    monkeypatch.delenv("B2_REGION", raising=False)
    monkeypatch.delenv("B2_ACCESS_KEY_ID", raising=False)
    monkeypatch.delenv("B2_SECRET_ACCESS_KEY", raising=False)

    s1 = settings_mod.get_settings()
    assert s1.B2_BUCKET_NAME == "root-bucket"
    assert s1.is_b2_configured is False

    # Create backend/.env AFTER startup with all 5 B2 vars + placeholder Groq key
    backend_env.write_text(
        "B2_ENDPOINT_URL=https://s3.us-west-004.backblazeb2.com\n"
        "B2_REGION=us-west-004\n"
        "B2_BUCKET_NAME=backend-bucket\n"
        "B2_ACCESS_KEY_ID=004abc1234567890123456789\n"
        "B2_SECRET_ACCESS_KEY=K004secretkeyvalue1234567890\n"
        "GROQ_API_KEY=your_groq_api_key_here\n",
        encoding="utf-8",
    )
    s2 = settings_mod.get_settings()
    assert s2.is_b2_configured is True
    assert s2.missing_b2_fields() == []
    # backend/.env overrides root.env
    assert s2.B2_BUCKET_NAME == "backend-bucket"
    # Template placeholder normalized to None cleanly
    assert s2.GROQ_API_KEY is None
    assert s2.is_groq_configured is False

    # OS env var overrides backend/.env
    monkeypatch.setenv("B2_BUCKET_NAME", "os-env-bucket")
    s3 = settings_mod.get_settings(force_reload=True)
    assert s3.B2_BUCKET_NAME == "os-env-bucket"
    settings_mod.clear_settings_cache()


def test_b2_diagnostic_states_distinguished(test_context):
    from botocore.exceptions import EndpointConnectionError
    from services.storage_service import B2StorageService

    settings = test_context["settings"]
    s3 = test_context["storage"].client
    svc = B2StorageService(settings=settings, s3_client=s3)

    # Configured without live probe
    cfg_only = svc.diagnose_connectivity(live_check=False)
    assert cfg_only["status"] == "configured"
    assert cfg_only["configured"] is True
    assert cfg_only["connected"] is False

    # Authentication failed (HeadBucket returns 403 -> list_objects_v2 returns InvalidAccessKeyId)
    s3.head_bucket.side_effect = ClientError(
        {"Error": {"Code": "403", "Message": "Forbidden"}},
        "HeadBucket",
    )
    s3.list_objects_v2.side_effect = ClientError(
        {"Error": {"Code": "InvalidAccessKeyId", "Message": "Malformed Access Key Id"}},
        "ListObjectsV2",
    )
    auth_fail = svc.diagnose_connectivity(live_check=True)
    assert auth_fail["status"] == "authentication_failed"
    assert auth_fail["configured"] is True
    assert auth_fail["connected"] is False
    assert auth_fail["details"]["operation"] == "ListObjectsV2"
    assert "test_secret_key" not in str(auth_fail)

    # Bucket inaccessible (NoSuchBucket)
    s3.list_objects_v2.side_effect = ClientError(
        {"Error": {"Code": "NoSuchBucket", "Message": "The specified bucket does not exist"}},
        "ListObjectsV2",
    )
    bucket_fail = svc.diagnose_connectivity(live_check=True)
    assert bucket_fail["status"] == "bucket_inaccessible"
    assert bucket_fail["configured"] is True
    assert bucket_fail["connected"] is False

    # Network unavailable
    s3.head_bucket.side_effect = EndpointConnectionError(endpoint_url="https://s3.us-west-004.backblazeb2.com")
    net_fail = svc.diagnose_connectivity(live_check=True)
    assert net_fail["status"] == "unavailable"
    assert net_fail["configured"] is True
    assert net_fail["connected"] is False


def test_quoted_credentials_preserved_and_dev_cors_symmetry(tmp_path):
    env_file = tmp_path / ".env"
    env_file.write_text(
        'B2_ENDPOINT_URL="https://s3.us-west-004.backblazeb2.com"\n'
        "B2_REGION='us-west-004'\n"
        'B2_BUCKET_NAME="AIdeo-bucket"\n'
        'B2_ACCESS_KEY_ID="004abc1234567890123456789"\n'
        "B2_SECRET_ACCESS_KEY='K004+secret/value=with==specials'\n"
        'FRONTEND_ORIGIN="http://localhost:5173"\n',
        encoding="utf-8",
    )
    s = Settings(_env_file=str(env_file), APP_ENV="development")
    assert s.B2_ACCESS_KEY_ID == "004abc1234567890123456789"
    assert s.B2_SECRET_ACCESS_KEY == "K004+secret/value=with==specials"
    assert "http://localhost:5173" in s.cors_origins
    assert "http://127.0.0.1:5173" in s.cors_origins

    prod = Settings(_env_file=None, APP_ENV="production", FRONTEND_ORIGIN="https://aideo.vercel.app")
    assert prod.cors_origins == ["https://aideo.vercel.app"]


def test_groq_authentication_failure_reported_distinctly():
    from api.routes.health import _check_groq
    from unittest.mock import patch

    s = Settings(_env_file=None, APP_ENV="development", GROQ_API_KEY="gsk_invalid_test_key")

    class AuthenticationError(Exception):
        pass

    with patch("groq.Groq") as mock_groq:
        mock_groq.return_value.models.list.side_effect = AuthenticationError("Error code: 401 - Invalid API Key")
        diag = _check_groq(s, probe=True)
        assert diag.status == "authentication_failed"
        assert diag.configured is True
        assert diag.connected is False
        assert "gsk_invalid_test_key" not in diag.message


def test_b2_cors_inspection_surfaces_missing_cors_warning(test_context):
    from services.storage_service import B2StorageService

    settings = test_context["settings"]
    s3 = test_context["storage"].client
    svc = B2StorageService(settings=settings, s3_client=s3)

    s3.get_bucket_cors.side_effect = ClientError(
        {"Error": {"Code": "NoSuchCorsConfiguration", "Message": "CORS does not exist"}},
        "GetBucketCors",
    )
    diag = svc.diagnose_connectivity(live_check=True)
    assert diag["status"] == "connected"
    assert diag["details"]["cors_configured"] is False
    assert "NoSuchCorsConfiguration" in diag["details"]["cors_issue"]

    s3.get_bucket_cors.side_effect = None
    s3.get_bucket_cors.return_value = {
        "CORSRules": [
            {
                "AllowedOrigins": ["http://localhost:5173"],
                "AllowedMethods": ["PUT", "GET", "HEAD"],
                "ExposeHeaders": ["ETag", "Content-Length"],
            }
        ]
    }
    diag_ok = svc.diagnose_connectivity(live_check=True)
    assert diag_ok["details"]["cors_configured"] is True
    assert "cors_issue" not in diag_ok["details"]
