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


def test_duplicate_processing_job_returns_409_conflict(test_context):
    from schemas.processing import JobStatus

    client = test_context["client"]
    video_svc = test_context["video_svc"]
    proc_svc = test_context["proc_svc"]

    video_svc.save_record(
        VideoRecord(
            video_id="vid_dup_guard",
            object_key="uploads/vid_dup_guard/original.mp4",
            filename="sample.mp4",
            download_filename="sample.mp4",
            content_type="video/mp4",
            size_bytes=1024,
        )
    )
    active_job = proc_svc.create_job(
        job_type="video_effect",
        video_id="vid_dup_guard",
        message="Active job",
    )
    proc_svc.update_job(active_job.job_id, status=JobStatus.PROCESSING, progress=40)

    dup_resp = client.post(
        "/api/processing/start",
        json={"video_id": "vid_dup_guard", "effect": "blur", "blur_level": "medium"},
    )
    assert dup_resp.status_code == 409


def test_workspace_delete_removes_associated_assets_and_is_idempotent(test_context):
    from schemas.processing import JobStatus

    client = test_context["client"]
    objects = test_context["objects"]
    video_svc = test_context["video_svc"]
    proc_svc = test_context["proc_svc"]
    settings = test_context["settings"]

    # Register target workspace: source video, custom background, processed output, temp dir
    orig_key = "uploads/vid_ws1/original.mp4"
    bg_key = "uploads/bg_ws1/bg.png"
    out_key = "processed/job_ws1/output.mp4"
    other_key = "uploads/vid_other/original.mp4"

    for k in (orig_key, bg_key, out_key, other_key):
        objects[k] = {"size": 512, "content_type": "video/mp4"}

    src_rec = VideoRecord(
        video_id="vid_ws1",
        object_key=orig_key,
        filename="lesson.mp4",
        download_filename="lesson.mp4",
        content_type="video/mp4",
        size_bytes=512,
    )
    bg_rec = VideoRecord(
        video_id="bg_ws1",
        object_key=bg_key,
        filename="bg.png",
        download_filename="bg.png",
        content_type="image/png",
        size_bytes=512,
        asset_kind="background_image",
    )
    other_rec = VideoRecord(
        video_id="vid_other",
        object_key=other_key,
        filename="other.mp4",
        download_filename="other.mp4",
        content_type="video/mp4",
        size_bytes=512,
    )
    video_svc.save_record(src_rec)
    video_svc.save_record(bg_rec)
    video_svc.save_record(other_rec)
    out_rec = video_svc.register_processed_video(
        video_id="out_ws1",
        object_key=out_key,
        source_record=src_rec,
        size_bytes=512,
        metadata=None,
        effect_applied="replace",
    )

    job_dir = settings.TEMP_DIR / "jobs" / "job_ws1"
    job_dir.mkdir(parents=True, exist_ok=True)
    (job_dir / "processed_lesson.mp4").write_bytes(b"temp")
    job = proc_svc.create_job(
        job_type="video_effect",
        video_id="vid_ws1",
        message="Done",
        background_image_key=bg_key,
        background_video_id="bg_ws1",
    )
    proc_svc.update_job(
        job.job_id,
        status=JobStatus.COMPLETED,
        output_video_id=out_rec.video_id,
        job_dir_path=str(job_dir),
    )

    resp = client.delete("/api/videos/vid_ws1")
    assert resp.status_code == 200
    body = resp.json()
    assert body["deleted"] is True
    assert set(body["deleted_keys"]) == {orig_key, out_key, bg_key}
    assert body["failed_keys"] == []
    assert body["cleaned_job_count"] == 1
    assert not job_dir.exists()

    # Unrelated video must remain intact
    assert other_key in objects
    assert video_svc.get_record("vid_other").object_key == other_key

    # Repeat DELETE must succeed idempotently
    repeat = client.delete("/api/videos/vid_ws1")
    assert repeat.status_code == 200
    assert repeat.json()["deleted"] is True
    assert repeat.json()["already_deleted"] is True


def test_workspace_delete_reports_partial_failure_and_blocks_active_jobs(test_context, monkeypatch):
    from botocore.exceptions import ClientError
    from schemas.processing import JobStatus

    client = test_context["client"]
    objects = test_context["objects"]
    storage = test_context["storage"]
    video_svc = test_context["video_svc"]
    proc_svc = test_context["proc_svc"]

    orig_key = "uploads/vid_partial/original.mp4"
    out_key = "processed/job_partial/output.mp4"
    objects[orig_key] = {"size": 256, "content_type": "video/mp4"}
    objects[out_key] = {"size": 256, "content_type": "video/mp4"}

    src_rec = VideoRecord(
        video_id="vid_partial",
        object_key=orig_key,
        filename="partial.mp4",
        download_filename="partial.mp4",
        content_type="video/mp4",
        size_bytes=256,
    )
    video_svc.save_record(src_rec)
    video_svc.register_processed_video(
        video_id="out_partial",
        object_key=out_key,
        source_record=src_rec,
        size_bytes=256,
        metadata=None,
        effect_applied="blur",
    )

    real_delete = storage.delete_object

    def fail_on_output(object_key, purge_all_versions=True):
        if object_key == out_key:
            raise ClientError({"Error": {"Code": "InternalError", "Message": "B2 error"}}, "DeleteObject")
        return real_delete(object_key, purge_all_versions=purge_all_versions)

    monkeypatch.setattr(storage, "delete_object", fail_on_output)
    partial_resp = client.delete("/api/videos/vid_partial")
    assert partial_resp.status_code == 502
    partial_body = partial_resp.json()
    assert orig_key in partial_body["deleted_keys"]
    assert out_key in partial_body["failed_keys"]
    assert orig_key not in objects
    assert out_key in objects

    # Retrying remaining output after transient failure succeeds
    monkeypatch.setattr(storage, "delete_object", real_delete)
    retry_resp = client.delete("/api/videos/out_partial")
    assert retry_resp.status_code == 200
    assert out_key not in objects

    # Active processing job blocks deletion with 409 Conflict
    busy_key = "uploads/vid_busy_del/original.mp4"
    objects[busy_key] = {"size": 256, "content_type": "video/mp4"}
    video_svc.save_record(
        VideoRecord(
            video_id="vid_busy_del",
            object_key=busy_key,
            filename="busy.mp4",
            download_filename="busy.mp4",
            content_type="video/mp4",
            size_bytes=256,
        )
    )
    job = proc_svc.create_job(job_type="video_effect", video_id="vid_busy_del", message="Running")
    proc_svc.update_job(job.job_id, status=JobStatus.PROCESSING, progress=15)

    conflict = client.delete("/api/videos/vid_busy_del")
    assert conflict.status_code == 409
    assert busy_key in objects


def test_workspace_delete_covers_missing_id_failed_job_missing_b2_permissions_and_unrelated_guard(
    test_context, monkeypatch
):
    from botocore.exceptions import ClientError
    from schemas.processing import JobStatus

    client = test_context["client"]
    objects = test_context["objects"]
    storage = test_context["storage"]
    video_svc = test_context["video_svc"]
    proc_svc = test_context["proc_svc"]
    settings = test_context["settings"]

    # 1. Truly missing video ID returns 404 (not falsely 200 idempotent)
    missing_id_resp = client.delete("/api/videos/vid_never_created")
    assert missing_id_resp.status_code == 404

    # 2. Failed processing job + unprocessed video cleanup
    orig_failed_key = "uploads/vid_failed_ws/original.mp4"
    objects[orig_failed_key] = {"size": 128, "content_type": "video/mp4"}
    video_svc.save_record(
        VideoRecord(
            video_id="vid_failed_ws",
            object_key=orig_failed_key,
            filename="failed.mp4",
            download_filename="failed.mp4",
            content_type="video/mp4",
            size_bytes=128,
        )
    )
    failed_dir = settings.TEMP_DIR / "jobs" / "job_failed_ws"
    failed_dir.mkdir(parents=True, exist_ok=True)
    failed_out = failed_dir / "processed_failed.mp4"
    failed_out.write_bytes(b"retained-output")
    failed_job = proc_svc.create_job(job_type="video_effect", video_id="vid_failed_ws", message="Failed")
    proc_svc.update_job(
        failed_job.job_id,
        status=JobStatus.FAILED,
        error="Timeout",
        upload_retryable=True,
        local_output_path=str(failed_out),
        job_dir_path=str(failed_dir),
    )

    del_failed = client.delete("/api/videos/vid_failed_ws")
    assert del_failed.status_code == 200
    assert orig_failed_key not in objects
    assert not failed_dir.exists()
    assert del_failed.json()["cleaned_job_count"] == 1

    # 3. Missing B2 object still clears backend metadata accurately (reported in not_found_keys)
    ghost_key = "uploads/vid_ghost_b2/original.mp4"
    video_svc.save_record(
        VideoRecord(
            video_id="vid_ghost_b2",
            object_key=ghost_key,
            filename="ghost.mp4",
            download_filename="ghost.mp4",
            content_type="video/mp4",
            size_bytes=128,
        )
    )
    ghost_resp = client.delete("/api/videos/vid_ghost_b2")
    assert ghost_resp.status_code == 200
    assert ghost_key in ghost_resp.json()["not_found_keys"]
    assert ghost_resp.json()["deleted_keys"] == []

    # 4. B2 permission failure returns 403 and preserves metadata + object
    perm_key = "uploads/vid_perm_err/original.mp4"
    objects[perm_key] = {"size": 128, "content_type": "video/mp4"}
    video_svc.save_record(
        VideoRecord(
            video_id="vid_perm_err",
            object_key=perm_key,
            filename="perm.mp4",
            download_filename="perm.mp4",
            content_type="video/mp4",
            size_bytes=128,
        )
    )
    real_delete = storage.delete_object

    def deny_delete(object_key, purge_all_versions=True):
        if object_key == perm_key:
            from services.storage_service import StoragePermissionError

            raise StoragePermissionError(f"Permission denied while deleting object '{perm_key}'.")
        return real_delete(object_key, purge_all_versions=purge_all_versions)

    monkeypatch.setattr(storage, "delete_object", deny_delete)
    perm_resp = client.delete("/api/videos/vid_perm_err")
    assert perm_resp.status_code == 403
    assert perm_key in objects
    monkeypatch.setattr(storage, "delete_object", real_delete)

    # 5. Attempt to delete an unrelated object via background_video_id is rejected (400)
    other_key = "uploads/vid_untouched/original.mp4"
    objects[other_key] = {"size": 128, "content_type": "video/mp4"}
    video_svc.save_record(
        VideoRecord(
            video_id="vid_untouched",
            object_key=other_key,
            filename="untouched.mp4",
            download_filename="untouched.mp4",
            content_type="video/mp4",
            size_bytes=128,
        )
    )
    bad_bg_resp = client.delete("/api/videos/vid_perm_err?background_video_id=vid_untouched")
    assert bad_bg_resp.status_code == 400
    assert other_key in objects

    # 6. Starting processing while video deletion is in progress returns 409 Conflict
    video_svc._deleting_video_ids.add("vid_untouched")
    try:
        proc_conflict = client.post(
            "/api/processing/start",
            json={"video_id": "vid_untouched", "effect": "blur", "blur_level": "medium"},
        )
        assert proc_conflict.status_code == 409
    finally:
        video_svc._deleting_video_ids.discard("vid_untouched")
