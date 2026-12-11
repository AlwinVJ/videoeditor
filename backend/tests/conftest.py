import os
from pathlib import Path
import shutil
import sys
from unittest.mock import MagicMock

import pytest
from fastapi.testclient import TestClient

BACKEND_DIR = Path(__file__).resolve().parent.parent
ROOT_DIR = BACKEND_DIR.parent
SAMPLE_VIDEO = ROOT_DIR / "sample.mp4"

if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from api.dependencies import (
    get_app_settings,
    get_broll_service,
    get_processing_service,
    get_storage_service,
    get_video_service,
)
from config.settings import Settings
from main import create_app
from services.processing_service import ProcessingService
from services.storage_service import B2StorageService
from services.transcription_service import TranscriptionAndBrollService
from services.video_service import VideoService


@pytest.fixture()
def isolated_env(tmp_path):
    """Build test Settings backed by ephemeral tmp_path and mock B2 credentials."""
    return Settings(
        APP_ENV="test",
        FRONTEND_ORIGIN="http://localhost:5173",
        B2_ENDPOINT_URL="https://s3.us-west-004.backblazeb2.com",
        B2_REGION="us-west-004",
        B2_BUCKET_NAME="aideo-test-bucket",
        B2_ACCESS_KEY_ID="test_key_id",
        B2_SECRET_ACCESS_KEY="test_secret_key",
        GROQ_API_KEY="gsk_test_mock_key",
        PIXABAY_API_KEY="pixabay_test_mock_key",
        MAX_UPLOAD_SIZE_MB=250,
        MAX_CONCURRENT_JOBS=2,
        PRESIGNED_URL_EXPIRY_SECONDS=900,
        MAX_VIDEO_DURATION_SECONDS=600.0,
        TEMP_DIR=tmp_path / "temp",
    )


@pytest.fixture()
def mock_b2_store():
    """In-memory simulated Backblaze B2 bucket backing mocked boto3 S3 client."""
    objects = {}
    s3 = MagicMock()

    def generate_presigned_url(ClientMethod, Params=None, ExpiresIn=900):
        Params = Params or {}
        key = Params.get("Key", "")
        action = "put" if ClientMethod == "put_object" else "get"
        return f"https://b2-mock.backblazeb2.com/{action}/{key}?expires={ExpiresIn}"

    def head_object(Bucket, Key):
        if Key not in objects:
            from botocore.exceptions import ClientError

            raise ClientError(
                {"Error": {"Code": "404", "Message": "Not Found"}},
                "HeadObject",
            )
        meta = objects[Key]
        return {
            "ContentLength": meta["size"],
            "ContentType": meta["content_type"],
            "ETag": '"mock-etag"',
        }

    def download_file(Bucket, Key, Filename):
        if Key not in objects:
            from botocore.exceptions import ClientError

            raise ClientError(
                {"Error": {"Code": "NoSuchKey", "Message": "Missing"}},
                "GetObject",
            )
        src_path = objects[Key].get("local_fixture")
        if src_path and Path(src_path).exists():
            shutil.copyfile(src_path, Filename)
        else:
            Path(Filename).write_bytes(objects[Key].get("bytes", b"mock-video-bytes"))

    def upload_file(Filename, Bucket, Key, ExtraArgs=None):
        p = Path(Filename)
        objects[Key] = {
            "size": p.stat().st_size,
            "content_type": (ExtraArgs or {}).get("ContentType", "video/mp4"),
            "bytes": p.read_bytes(),
        }

    def list_object_versions(Bucket, Prefix=""):
        versions = [
            {"Key": k, "VersionId": "ver-1"}
            for k in objects
            if k.startswith(Prefix)
        ]
        return {"Versions": versions, "DeleteMarkers": []}

    def delete_objects(Bucket, Delete):
        for item in Delete.get("Objects", []):
            objects.pop(item["Key"], None)
        return {"Deleted": Delete.get("Objects", [])}

    def delete_object(Bucket, Key):
        objects.pop(Key, None)
        return {}

    s3.generate_presigned_url.side_effect = generate_presigned_url
    s3.head_object.side_effect = head_object
    s3.download_file.side_effect = download_file
    s3.upload_file.side_effect = upload_file
    s3.list_object_versions.side_effect = list_object_versions
    s3.delete_objects.side_effect = delete_objects
    s3.delete_object.side_effect = delete_object

    return s3, objects


@pytest.fixture()
def test_context(isolated_env, mock_b2_store):
    s3_client, objects = mock_b2_store
    storage = B2StorageService(isolated_env, s3_client=s3_client)
    video_svc = VideoService(isolated_env, storage)
    proc_svc = ProcessingService(isolated_env, storage, video_svc)
    broll_svc = TranscriptionAndBrollService(isolated_env, storage, video_svc, proc_svc)

    app = create_app()
    app.dependency_overrides[get_app_settings] = lambda: isolated_env
    app.dependency_overrides[get_storage_service] = lambda: storage
    app.dependency_overrides[get_video_service] = lambda: video_svc
    app.dependency_overrides[get_processing_service] = lambda: proc_svc
    app.dependency_overrides[get_broll_service] = lambda: broll_svc

    client = TestClient(app)
    yield {
        "client": client,
        "settings": isolated_env,
        "storage": storage,
        "video_svc": video_svc,
        "proc_svc": proc_svc,
        "broll_svc": broll_svc,
        "objects": objects,
        "sample_video": SAMPLE_VIDEO,
    }
    app.dependency_overrides.clear()
