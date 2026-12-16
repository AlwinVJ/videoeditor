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
        _env_file=None,
        APP_ENV="test",
        FRONTEND_ORIGIN="http://localhost:5173",
        B2_ENDPOINT_URL="https://s3.us-west-004.backblazeb2.com",
        B2_REGION="us-west-004",
        B2_BUCKET_NAME="aideo-test-bucket",
        B2_ACCESS_KEY_ID="test_key_id",
        B2_SECRET_ACCESS_KEY="test_secret_key",
        GROQ_API_KEY="gsk_test_mock_key",
        PIXABAY_API_KEY="pixabay_test_mock_key",
        MAX_UPLOAD_SIZE_MB=1024,
        MAX_CONCURRENT_JOBS=2,
        PRESIGNED_URL_EXPIRY_SECONDS=900,
        MAX_VIDEO_DURATION_SECONDS=600.0,
        TEMP_DIR=tmp_path / "temp",
    )


@pytest.fixture()
def mock_b2_store():
    """In-memory simulated Backblaze B2 bucket backing mocked boto3 S3 client."""
    objects = {}
    multipart_uploads = {}
    s3 = MagicMock()

    def generate_presigned_url(ClientMethod, Params=None, ExpiresIn=900):
        Params = Params or {}
        key = Params.get("Key", "")
        if ClientMethod == "upload_part":
            part_num = Params.get("PartNumber", 1)
            return f"https://b2-mock.backblazeb2.com/part/{key}?partNumber={part_num}&expires={ExpiresIn}"
        action = "put" if ClientMethod == "put_object" else "get"
        return f"https://b2-mock.backblazeb2.com/{action}/{key}?expires={ExpiresIn}"

    def create_multipart_upload(Bucket, Key, ContentType="video/mp4"):
        upload_id = f"mpu_{len(multipart_uploads) + 1}"
        multipart_uploads[upload_id] = {
            "key": Key,
            "content_type": ContentType,
            "expected_size": 0,
        }
        return {"UploadId": upload_id}

    def complete_multipart_upload(Bucket, Key, UploadId, MultipartUpload):
        from botocore.exceptions import ClientError

        session = multipart_uploads.pop(UploadId, None)
        if not session or session["key"] != Key:
            raise ClientError(
                {"Error": {"Code": "NoSuchUpload", "Message": "Upload not found"}},
                "CompleteMultipartUpload",
            )
        parts = (MultipartUpload or {}).get("Parts", [])
        if not parts:
            raise ClientError(
                {"Error": {"Code": "InvalidPart", "Message": "No parts supplied"}},
                "CompleteMultipartUpload",
            )
        # Preserve mocked uploaded size if pre-seeded in tests; default to part count * 16 MiB
        existing = objects.get(Key, {})
        entry = {
            "size": existing.get("size", len(parts) * 16 * 1024 * 1024),
            "content_type": session["content_type"],
        }
        if "bytes" in existing:
            entry["bytes"] = existing["bytes"]
        if "local_fixture" in existing:
            entry["local_fixture"] = existing["local_fixture"]
        objects[Key] = entry
        return {"ETag": '"mock-mpu-etag"'}

    def abort_multipart_upload(Bucket, Key, UploadId):
        multipart_uploads.pop(UploadId, None)
        return {}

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

    def list_object_versions(
        Bucket, Prefix="", KeyMarker=None, VersionIdMarker=None
    ):
        matched = sorted(k for k in objects if k.startswith(Prefix))
        if KeyMarker:
            matched = [k for k in matched if k >= KeyMarker]
        versions = [{"Key": k, "VersionId": "ver-1"} for k in matched]
        return {"Versions": versions, "DeleteMarkers": [], "IsTruncated": False}

    def delete_objects(Bucket, Delete):
        for item in Delete.get("Objects", []):
            objects.pop(item["Key"], None)
        return {"Deleted": Delete.get("Objects", [])}

    def delete_object(Bucket, Key):
        objects.pop(Key, None)
        return {}

    def put_object(Bucket, Key, Body=b"", ContentType="application/json"):
        raw = Body.encode("utf-8") if isinstance(Body, str) else bytes(Body)
        objects[Key] = {
            "size": len(raw),
            "content_type": ContentType,
            "bytes": raw,
        }
        return {"ETag": '"mock-put-etag"'}

    def get_object(Bucket, Key, Range=None):
        import io
        from botocore.exceptions import ClientError

        if isinstance(s3.get_object.return_value, dict):
            return s3.get_object.return_value
        entry = objects.get(Key)
        if not Key.startswith(("temporary/", "processed/")) and not (entry and "local_fixture" in entry):
            return {"Body": None}
        if Key not in objects:
            raise ClientError(
                {"Error": {"Code": "NoSuchKey", "Message": "Missing"}},
                "GetObject",
            )
        if "bytes" in entry:
            raw = entry["bytes"]
        elif entry.get("local_fixture") and Path(entry["local_fixture"]).exists():
            raw = Path(entry["local_fixture"]).read_bytes()
        else:
            raw = b""
        total_len = len(raw)
        if Range:
            spec = str(Range).replace("bytes=", "").strip()
            start_s, end_s = spec.split("-", 1)
            start = int(start_s) if start_s else 0
            end = int(end_s) if end_s else total_len - 1
            if start < 0 or start >= total_len or end < start:
                raise ClientError(
                    {"Error": {"Code": "InvalidRange", "Message": "Invalid Range"}},
                    "GetObject",
                )
            sliced = raw[start : end + 1]
            return {
                "Body": io.BytesIO(sliced),
                "ContentLength": len(sliced),
                "ContentRange": f"bytes {start}-{min(end, total_len - 1)}/{total_len}",
            }
        return {"Body": io.BytesIO(raw), "ContentLength": total_len}

    def list_objects_v2(Bucket, Prefix="", MaxKeys=1000, ContinuationToken=None):
        matched = sorted(k for k in objects if k.startswith(Prefix))
        contents = [{"Key": k, "Size": objects[k].get("size", 0)} for k in matched[:MaxKeys]]
        return {"Contents": contents, "IsTruncated": False}

    def list_multipart_uploads(
        Bucket, Prefix="", KeyMarker=None, UploadIdMarker=None
    ):
        matched = [
            {"Key": meta["key"], "UploadId": uid}
            for uid, meta in multipart_uploads.items()
            if meta["key"].startswith(Prefix)
        ]
        return {"Uploads": matched, "IsTruncated": False}

    s3.generate_presigned_url.side_effect = generate_presigned_url
    s3.create_multipart_upload.side_effect = create_multipart_upload
    s3.complete_multipart_upload.side_effect = complete_multipart_upload
    s3.abort_multipart_upload.side_effect = abort_multipart_upload
    s3.head_object.side_effect = head_object
    s3.download_file.side_effect = download_file
    s3.upload_file.side_effect = upload_file
    s3.list_object_versions.side_effect = list_object_versions
    s3.delete_objects.side_effect = delete_objects
    s3.delete_object.side_effect = delete_object
    s3.put_object.side_effect = put_object
    s3.get_object.side_effect = get_object
    s3.list_objects_v2.side_effect = list_objects_v2
    s3.list_multipart_uploads.side_effect = list_multipart_uploads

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
