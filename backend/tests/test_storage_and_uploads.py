import pytest

from config.settings import Settings
from services.storage_service import (
    B2StorageService,
    StorageConfigurationError,
    StorageValidationError,
)
from services.video_service import generate_clean_download_filename


def test_storage_initialization_missing_credentials():
    empty_settings = Settings(
        APP_ENV="test",
        B2_ENDPOINT_URL=None,
        B2_REGION=None,
        B2_BUCKET_NAME=None,
        B2_ACCESS_KEY_ID=None,
        B2_SECRET_ACCESS_KEY=None,
    )
    svc = B2StorageService(empty_settings)
    with pytest.raises(StorageConfigurationError):
        _ = svc.client


def test_storage_key_validation_prevents_traversal():
    with pytest.raises(StorageValidationError):
        B2StorageService.validate_object_key("../etc/passwd")
    with pytest.raises(StorageValidationError):
        B2StorageService.validate_object_key("/uploads/vid/original.mp4")
    with pytest.raises(StorageValidationError):
        B2StorageService.validate_object_key("private/secret.mp4")
    assert (
        B2StorageService.validate_object_key("uploads/vid_1/original.mp4", required_prefix="uploads/")
        == "uploads/vid_1/original.mp4"
    )


def test_presign_complete_download_and_delete_flow(test_context):
    client = test_context["client"]
    objects = test_context["objects"]

    # 1. Presign upload
    presign_resp = client.post(
        "/api/uploads/presign",
        json={
            "filename": "Module_24.mp4",
            "content_type": "video/mp4",
            "size_bytes": 2048,
            "asset_kind": "video",
        },
    )
    assert presign_resp.status_code == 200
    p_data = presign_resp.json()
    assert p_data["object_key"].startswith("uploads/")
    assert "upload_url" in p_data

    # Simulate direct browser PUT upload to B2
    objects[p_data["object_key"]] = {
        "size": 2048,
        "content_type": "video/mp4",
        "bytes": b"x" * 2048,
    }

    # 2. Confirm upload
    complete_resp = client.post(
        "/api/uploads/complete",
        json={
            "upload_id": p_data["upload_id"],
            "video_id": p_data["video_id"],
            "object_key": p_data["object_key"],
            "filename": "Module_24.mp4",
            "content_type": "video/mp4",
            "size_bytes": 2048,
            "asset_kind": "video",
        },
    )
    assert complete_resp.status_code == 200
    c_data = complete_resp.json()
    assert c_data["status"] == "uploaded"
    assert c_data["preview_url"] is not None

    # 3. Video detail & download URL
    detail_resp = client.get(f"/api/videos/{p_data['video_id']}")
    assert detail_resp.status_code == 200
    assert detail_resp.json()["download_filename"] == "Module_24.mp4"

    dl_resp = client.get(f"/api/videos/{p_data['video_id']}/download")
    assert dl_resp.status_code == 200
    assert "download_url" in dl_resp.json()

    # 4. Delete object (including versioned purge)
    del_resp = client.delete(f"/api/videos/{p_data['video_id']}")
    assert del_resp.status_code == 200
    assert del_resp.json()["deleted"] is True
    assert p_data["object_key"] not in objects


def test_file_validation_rejects_invalid_type_and_oversize(test_context):
    client = test_context["client"]

    bad_ext = client.post(
        "/api/uploads/presign",
        json={
            "filename": "malware.exe",
            "content_type": "video/mp4",
            "size_bytes": 100,
            "asset_kind": "video",
        },
    )
    assert bad_ext.status_code == 400

    oversize = client.post(
        "/api/uploads/presign",
        json={
            "filename": "huge.mp4",
            "content_type": "video/mp4",
            "size_bytes": 500 * 1024 * 1024,
            "asset_kind": "video",
        },
    )
    assert oversize.status_code == 400


def test_complete_upload_missing_object_returns_404(test_context):
    client = test_context["client"]
    resp = client.post(
        "/api/uploads/complete",
        json={
            "upload_id": "upl_missing",
            "video_id": "vid_missing",
            "object_key": "uploads/vid_missing/original.mp4",
            "filename": "video.mp4",
            "content_type": "video/mp4",
            "size_bytes": 1024,
            "asset_kind": "video",
        },
    )
    assert resp.status_code == 404


def test_clean_download_filename():
    assert (
        generate_clean_download_filename("processed_Module_24_20261112_081146_f87e54.mp4")
        == "processed_Module_24.mp4"
    )
    assert (
        generate_clean_download_filename("broll_Demo_20261112_081146_a1b2c3.mp4")
        == "broll_Demo.mp4"
    )
