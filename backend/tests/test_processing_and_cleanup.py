import time
from botocore.exceptions import ReadTimeoutError
from services.video_service import VideoRecord


def test_async_processing_workflow_and_temp_cleanup(test_context):
    client = test_context["client"]
    objects = test_context["objects"]
    video_svc = test_context["video_svc"]
    settings = test_context["settings"]
    sample_video = test_context["sample_video"]

    assert sample_video.exists(), "sample.mp4 is required for end-to-end processing test"

    key = "uploads/vid_e2e/original.mp4"
    objects[key] = {
        "size": sample_video.stat().st_size,
        "content_type": "video/mp4",
        "local_fixture": str(sample_video),
    }
    video_svc.save_record(
        VideoRecord(
            video_id="vid_e2e",
            object_key=key,
            filename="sample.mp4",
            download_filename="sample.mp4",
            content_type="video/mp4",
            size_bytes=sample_video.stat().st_size,
        )
    )

    start_resp = client.post(
        "/api/processing/start",
        json={"video_id": "vid_e2e", "effect": "blur", "blur_level": "light"},
    )
    assert start_resp.status_code == 202
    job_id = start_resp.json()["job_id"]

    final_payload = None
    for _ in range(60):
        poll = client.get(f"/api/processing/{job_id}")
        assert poll.status_code == 200
        final_payload = poll.json()
        if final_payload["status"] in ("completed", "failed"):
            break
        time.sleep(0.25)

    assert final_payload is not None
    assert final_payload["status"] == "completed", final_payload
    assert final_payload["progress"] == 100
    assert final_payload["output_video_id"] is not None

    output_key = f"processed/{job_id}/output.mp4"
    assert output_key in objects
    assert objects[output_key]["size"] > 0

    # Verify temporary job scratch directory was cleaned up
    assert not (settings.TEMP_DIR / "jobs" / job_id).exists()

    # Verify download URL works for output video
    dl = client.get(f"/api/videos/{final_payload['output_video_id']}/download")
    assert dl.status_code == 200
    assert dl.json()["filename"] == "processed_sample.mp4"


def test_processing_failure_on_missing_background_image(test_context):
    client = test_context["client"]
    video_svc = test_context["video_svc"]

    video_svc.save_record(
        VideoRecord(
            video_id="vid_nobg",
            object_key="uploads/vid_nobg/original.mp4",
            filename="sample.mp4",
            download_filename="sample.mp4",
            content_type="video/mp4",
            size_bytes=1024,
        )
    )

    resp = client.post(
        "/api/processing/start",
        json={"video_id": "vid_nobg", "effect": "replace", "blur_level": "medium"},
    )
    assert resp.status_code == 400


def test_processing_worker_failure_marks_job_failed_and_cleans_up(test_context):
    client = test_context["client"]
    video_svc = test_context["video_svc"]
    settings = test_context["settings"]

    # Register record pointing to an object missing from B2 so download fails inside worker
    video_svc.save_record(
        VideoRecord(
            video_id="vid_broken",
            object_key="uploads/vid_broken/original.mp4",
            filename="missing.mp4",
            download_filename="missing.mp4",
            content_type="video/mp4",
            size_bytes=1024,
        )
    )

    start_resp = client.post(
        "/api/processing/start",
        json={"video_id": "vid_broken", "effect": "white", "blur_level": "medium"},
    )
    assert start_resp.status_code == 202
    job_id = start_resp.json()["job_id"]

    final_payload = None
    for _ in range(30):
        poll = client.get(f"/api/processing/{job_id}")
        final_payload = poll.json()
        if final_payload["status"] in ("completed", "failed"):
            break
        time.sleep(0.1)

    assert final_payload["status"] == "failed"
    assert final_payload["error"]
    assert final_payload["upload_retryable"] is False
    assert not (settings.TEMP_DIR / "jobs" / job_id).exists()


def test_output_upload_failure_retains_output_and_retry_upload_succeeds(test_context):
    client = test_context["client"]
    objects = test_context["objects"]
    storage = test_context["storage"]
    video_svc = test_context["video_svc"]
    settings = test_context["settings"]
    sample_video = test_context["sample_video"]

    storage._upload_retry_backoff_seconds = 0.0
    key = "uploads/vid_retry/original.mp4"
    objects[key] = {
        "size": sample_video.stat().st_size,
        "content_type": "video/mp4",
        "local_fixture": str(sample_video),
    }
    video_svc.save_record(
        VideoRecord(
            video_id="vid_retry",
            object_key=key,
            filename="sample.mp4",
            download_filename="sample.mp4",
            content_type="video/mp4",
            size_bytes=sample_video.stat().st_size,
        )
    )

    original_upload = storage.transfer_client.upload_file.side_effect
    storage.transfer_client.upload_file.side_effect = ReadTimeoutError(
        endpoint_url="https://s3.us-west-004.backblazeb2.com"
    )

    start_resp = client.post(
        "/api/processing/start",
        json={"video_id": "vid_retry", "effect": "white", "blur_level": "medium"},
    )
    assert start_resp.status_code == 202
    job_id = start_resp.json()["job_id"]

    failed_payload = None
    for _ in range(60):
        poll = client.get(f"/api/processing/{job_id}")
        failed_payload = poll.json()
        if failed_payload["status"] in ("completed", "failed"):
            break
        time.sleep(0.2)

    assert failed_payload is not None
    assert failed_payload["status"] == "failed"
    assert failed_payload["upload_retryable"] is True
    assert failed_payload["output_video_id"] is None
    assert "timed out" in failed_payload["error"].lower()

    # Source input file was removed while processed output file was retained for retry
    job_dir = settings.TEMP_DIR / "jobs" / job_id
    retained_output = job_dir / "processed_sample.mp4"
    assert retained_output.exists() and retained_output.stat().st_size > 0
    assert not (job_dir / "input.mp4").exists()

    # Restore healthy S3 upload and trigger upload-only retry
    storage.transfer_client.upload_file.side_effect = original_upload
    retry_resp = client.post(f"/api/processing/{job_id}/retry-upload")
    assert retry_resp.status_code == 202

    retried_payload = None
    for _ in range(40):
        poll = client.get(f"/api/processing/{job_id}")
        retried_payload = poll.json()
        if retried_payload["status"] in ("completed", "failed"):
            break
        time.sleep(0.15)

    assert retried_payload is not None
    assert retried_payload["status"] == "completed"
    assert retried_payload["progress"] == 100
    assert retried_payload["upload_retryable"] is False
    assert retried_payload["output_video_id"] is not None

    output_key = f"processed/{job_id}/output.mp4"
    assert output_key in objects
    assert not job_dir.exists()

    dl = client.get(f"/api/videos/{retried_payload['output_video_id']}/download")
    assert dl.status_code == 200
    assert dl.json()["filename"] == "processed_sample.mp4"


def test_broll_compose_output_upload_failure_and_retry_upload(test_context, monkeypatch):
    client = test_context["client"]
    objects = test_context["objects"]
    storage = test_context["storage"]
    video_svc = test_context["video_svc"]
    settings = test_context["settings"]
    sample_video = test_context["sample_video"]

    storage._upload_retry_backoff_seconds = 0.0
    key = "uploads/vid_broll_retry/original.mp4"
    objects[key] = {
        "size": sample_video.stat().st_size,
        "content_type": "video/mp4",
        "local_fixture": str(sample_video),
    }
    video_svc.save_record(
        VideoRecord(
            video_id="vid_broll_retry",
            object_key=key,
            filename="Module_24.mp4",
            download_filename="Module_24.mp4",
            content_type="video/mp4",
            size_bytes=sample_video.stat().st_size,
        )
    )

    def fake_compose(original_video_path, broll_placements, output_path, temp_dir, progress_callback=None, timeout=180):
        output_path.parent.mkdir(parents=True, exist_ok=True)
        output_path.write_bytes(sample_video.read_bytes())
        return output_path

    monkeypatch.setattr("services.transcription_service.compose_broll_video", fake_compose)

    original_upload = storage.transfer_client.upload_file.side_effect
    storage.transfer_client.upload_file.side_effect = ReadTimeoutError(
        endpoint_url="https://s3.us-west-004.backblazeb2.com"
    )

    start_resp = client.post(
        "/api/broll/compose",
        json={
            "video_id": "vid_broll_retry",
            "placements": [{"clip": {"id": 1, "keyword": "nature"}, "start": 0.0, "end": 1.0}],
        },
    )
    assert start_resp.status_code == 202
    job_id = start_resp.json()["job_id"]

    failed_payload = None
    for _ in range(40):
        poll = client.get(f"/api/broll/{job_id}")
        failed_payload = poll.json()
        if failed_payload["status"] in ("completed", "failed"):
            break
        time.sleep(0.1)

    assert failed_payload is not None
    assert failed_payload["status"] == "failed"
    assert failed_payload["upload_retryable"] is True
    job_dir = settings.TEMP_DIR / "jobs" / job_id
    assert (job_dir / "broll_Module_24.mp4").exists()

    storage.transfer_client.upload_file.side_effect = original_upload
    retry_resp = client.post(f"/api/broll/{job_id}/retry-upload")
    assert retry_resp.status_code == 202

    retried_payload = None
    for _ in range(40):
        poll = client.get(f"/api/broll/{job_id}")
        retried_payload = poll.json()
        if retried_payload["status"] in ("completed", "failed"):
            break
        time.sleep(0.1)

    assert retried_payload is not None
    assert retried_payload["status"] == "completed"
    assert retried_payload["output_video_id"] is not None
    assert not job_dir.exists()
    dl = client.get(f"/api/videos/{retried_payload['output_video_id']}/download")
    assert dl.status_code == 200
    assert dl.json()["filename"] == "broll_Module_24.mp4"
