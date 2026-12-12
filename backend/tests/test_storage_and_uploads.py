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
            "size_bytes": 1073741825,
            "asset_kind": "video",
        },
    )
    assert oversize.status_code == 400

    exact_1gb = client.post(
        "/api/uploads/multipart/init",
        json={
            "filename": "exact_1gb.mp4",
            "content_type": "video/mp4",
            "size_bytes": 1073741824,
            "asset_kind": "video",
        },
    )
    assert exact_1gb.status_code == 200
    assert exact_1gb.json()["total_parts"] == 64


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


def test_multipart_upload_init_presign_complete_and_abort(test_context):
    client = test_context["client"]
    objects = test_context["objects"]
    size_500mb = 500 * 1024 * 1024

    # 1. Init multipart upload
    init_resp = client.post(
        "/api/uploads/multipart/init",
        json={
            "filename": "lecture_500mb.mp4",
            "content_type": "video/mp4",
            "size_bytes": size_500mb,
            "asset_kind": "video",
        },
    )
    assert init_resp.status_code == 200
    init_data = init_resp.json()
    assert init_data["total_parts"] == 32
    assert init_data["part_size_bytes"] == 16 * 1024 * 1024

    # 2. Presign individual part URL
    part_resp = client.post(
        "/api/uploads/multipart/presign-part",
        json={
            "object_key": init_data["object_key"],
            "b2_upload_id": init_data["b2_upload_id"],
            "part_number": 1,
        },
    )
    assert part_resp.status_code == 200
    assert "partNumber=1" in part_resp.json()["upload_url"]

    # Seed expected size for mock head_object verification
    objects[init_data["object_key"]] = {
        "size": size_500mb,
        "content_type": "video/mp4",
        "bytes": b"mock-500mb",
    }

    # 3. Complete multipart upload
    parts = [{"part_number": i, "etag": f'"etag-{i}"'} for i in range(1, 33)]
    comp_resp = client.post(
        "/api/uploads/multipart/complete",
        json={
            "upload_id": init_data["upload_id"],
            "video_id": init_data["video_id"],
            "object_key": init_data["object_key"],
            "b2_upload_id": init_data["b2_upload_id"],
            "filename": "lecture_500mb.mp4",
            "content_type": "video/mp4",
            "size_bytes": size_500mb,
            "asset_kind": "video",
            "parts": parts,
        },
    )
    assert comp_resp.status_code == 200
    comp_data = comp_resp.json()
    assert comp_data["size_bytes"] == size_500mb
    assert comp_data["preview_url"] is not None

    # 4. Abort flow invalidates session cleanly
    abort_init = client.post(
        "/api/uploads/multipart/init",
        json={
            "filename": "aborted.mp4",
            "content_type": "video/mp4",
            "size_bytes": 32 * 1024 * 1024,
            "asset_kind": "video",
        },
    ).json()
    abort_resp = client.post(
        "/api/uploads/multipart/abort",
        json={
            "object_key": abort_init["object_key"],
            "b2_upload_id": abort_init["b2_upload_id"],
        },
    )
    assert abort_resp.status_code == 200
    assert abort_resp.json()["aborted"] is True

    expired_complete = client.post(
        "/api/uploads/multipart/complete",
        json={
            "upload_id": abort_init["upload_id"],
            "video_id": abort_init["video_id"],
            "object_key": abort_init["object_key"],
            "b2_upload_id": abort_init["b2_upload_id"],
            "filename": "aborted.mp4",
            "content_type": "video/mp4",
            "size_bytes": 32 * 1024 * 1024,
            "asset_kind": "video",
            "parts": [{"part_number": 1, "etag": '"e1"'}],
        },
    )
    assert expired_complete.status_code == 404


def test_video_validation_rejects_corrupt_header_and_excess_duration(test_context, monkeypatch):
    client = test_context["client"]
    storage = test_context["storage"]
    objects = test_context["objects"]

    presign = client.post(
        "/api/uploads/presign",
        json={
            "filename": "fake_video.mp4",
            "content_type": "video/mp4",
            "size_bytes": 4096,
            "asset_kind": "video",
        },
    ).json()

    # Spoofed executable disguised as .mp4
    objects[presign["object_key"]] = {"size": 4096, "content_type": "video/mp4"}

    class _FakeBody:
        def __init__(self, data: bytes):
            self._data = data

        def read(self):
            return self._data

    storage.client.get_object.return_value = {"Body": _FakeBody(b"MZ\x90\x00not_an_mp4_header!")}
    bad_header = client.post(
        "/api/uploads/complete",
        json={
            "upload_id": presign["upload_id"],
            "video_id": presign["video_id"],
            "object_key": presign["object_key"],
            "filename": "fake_video.mp4",
            "content_type": "video/mp4",
            "size_bytes": 4096,
            "asset_kind": "video",
        },
    )
    assert bad_header.status_code == 400
    assert "container header" in bad_header.json()["detail"].lower()

    # Valid MP4 ftyp header, but duration exceeds MAX_VIDEO_DURATION_SECONDS
    storage.client.get_object.return_value = {"Body": _FakeBody(b"\x00\x00\x00\x18ftypmp42\x00\x00\x00\x00")}
    monkeypatch.setattr(
        "services.video_service.get_video_metadata",
        lambda _url: {"width": 1920, "height": 1080, "fps": 30.0, "total_frames": 30000, "duration": 1000.0},
    )
    too_long = client.post(
        "/api/uploads/complete",
        json={
            "upload_id": presign["upload_id"],
            "video_id": presign["video_id"],
            "object_key": presign["object_key"],
            "filename": "fake_video.mp4",
            "content_type": "video/mp4",
            "size_bytes": 4096,
            "asset_kind": "video",
        },
    )
    assert too_long.status_code == 400
    assert "maximum processing limit" in too_long.json()["detail"].lower()


def test_multipart_validation_rejects_invalid_part_number_missing_etag_and_size_mismatch(test_context):
    client = test_context["client"]
    objects = test_context["objects"]

    init_resp = client.post(
        "/api/uploads/multipart/init",
        json={
            "filename": "clip.mp4",
            "content_type": "video/mp4",
            "size_bytes": 20 * 1024 * 1024,
            "asset_kind": "video",
        },
    )
    assert init_resp.status_code == 200
    init_data = init_resp.json()

    # Invalid part numbers (0 and >10000) rejected cleanly
    assert client.post(
        "/api/uploads/multipart/presign-part",
        json={
            "object_key": init_data["object_key"],
            "b2_upload_id": init_data["b2_upload_id"],
            "part_number": 0,
        },
    ).status_code == 422

    assert client.post(
        "/api/uploads/multipart/presign-part",
        json={
            "object_key": init_data["object_key"],
            "b2_upload_id": init_data["b2_upload_id"],
            "part_number": 10001,
        },
    ).status_code == 422

    # Missing ETag rejected cleanly
    assert client.post(
        "/api/uploads/multipart/complete",
        json={
            "upload_id": init_data["upload_id"],
            "video_id": init_data["video_id"],
            "object_key": init_data["object_key"],
            "b2_upload_id": init_data["b2_upload_id"],
            "filename": "clip.mp4",
            "content_type": "video/mp4",
            "size_bytes": 20 * 1024 * 1024,
            "asset_kind": "video",
            "parts": [{"part_number": 1, "etag": ""}],
        },
    ).status_code == 422

    # Size mismatch between completed B2 object and declared payload size rejected
    objects[init_data["object_key"]] = {
        "size": 1024,
        "content_type": "video/mp4",
        "bytes": b"mismatch",
    }
    mismatch_resp = client.post(
        "/api/uploads/multipart/complete",
        json={
            "upload_id": init_data["upload_id"],
            "video_id": init_data["video_id"],
            "object_key": init_data["object_key"],
            "b2_upload_id": init_data["b2_upload_id"],
            "filename": "clip.mp4",
            "content_type": "video/mp4",
            "size_bytes": 20 * 1024 * 1024,
            "asset_kind": "video",
            "parts": [{"part_number": 1, "etag": '"e1"'}],
        },
    )
    assert mismatch_resp.status_code == 400
    assert "does not match" in mismatch_resp.json()["detail"].lower()

    # Non-contiguous part numbers (missing Part 1 when Part 2 supplied) rejected cleanly
    gap_resp = client.post(
        "/api/uploads/multipart/complete",
        json={
            "upload_id": init_data["upload_id"],
            "video_id": init_data["video_id"],
            "object_key": init_data["object_key"],
            "b2_upload_id": init_data["b2_upload_id"],
            "filename": "clip.mp4",
            "content_type": "video/mp4",
            "size_bytes": 20 * 1024 * 1024,
            "asset_kind": "video",
            "parts": [{"part_number": 2, "etag": '"e2"'}],
        },
    )
    assert gap_resp.status_code == 400
    assert "contiguous" in gap_resp.json()["detail"].lower()
