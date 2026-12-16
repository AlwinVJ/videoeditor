import time
from concurrent.futures import Future

from schemas.processing import BlurLevel, EffectType, JobStatus
from services.video_service import VideoRecord


def test_queue_worker_exception_and_slot_waiting(test_context, monkeypatch):
    proc_svc = test_context["proc_svc"]
    video_svc = test_context["video_svc"]
    objects = test_context["objects"]
    sample_video = test_context["sample_video"]

    key = "uploads/vid_q1/original.mp4"
    objects[key] = {
        "size": sample_video.stat().st_size,
        "content_type": "video/mp4",
        "local_fixture": str(sample_video),
    }
    video_svc.save_record(
        VideoRecord(
            video_id="vid_q1",
            object_key=key,
            filename="sample.mp4",
            download_filename="sample.mp4",
            content_type="video/mp4",
            size_bytes=sample_video.stat().st_size,
        )
    )

    # Simulate Future failing via unhandled exception callback (guarantees job never stays QUEUED)
    job = proc_svc.create_job("video_effect", "vid_q1", "Queued for test")
    broken_future: Future = Future()
    broken_future.set_exception(RuntimeError("Simulated pre-try worker crash"))
    proc_svc._on_worker_future_done(job.job_id, broken_future)

    updated = proc_svc.get_job(job.job_id)
    assert updated.status == JobStatus.FAILED
    assert "crash" in (updated.error or "").lower()

    # Simulate submit failure -> fails job immediately instead of leaving it QUEUED
    job2 = proc_svc.create_job("video_effect", "vid_q1", "Queued for submit fail")
    monkeypatch.setattr(proc_svc, "_shutting_down", True)
    try:
        try:
            proc_svc.submit_background_task(lambda: None, job_id=job2.job_id)
        except RuntimeError:
            pass
    finally:
        monkeypatch.setattr(proc_svc, "_shutting_down", False)

    assert proc_svc.get_job(job2.job_id).status == JobStatus.FAILED


def test_server_restart_recovery_completed_and_interrupted_jobs(test_context):
    client = test_context["client"]
    proc_svc = test_context["proc_svc"]
    video_svc = test_context["video_svc"]
    objects = test_context["objects"]
    sample_video = test_context["sample_video"]

    src_key = "uploads/vid_rec1/original.mp4"
    objects[src_key] = {
        "size": sample_video.stat().st_size,
        "content_type": "video/mp4",
        "local_fixture": str(sample_video),
    }
    video_svc.save_record(
        VideoRecord(
            video_id="vid_rec1",
            object_key=src_key,
            filename="sample.mp4",
            download_filename="sample.mp4",
            content_type="video/mp4",
            size_bytes=sample_video.stat().st_size,
        )
    )

    # 1. Start and finish a real job so B2 state manifests are persisted
    start_resp = client.post(
        "/api/processing/start",
        json={"video_id": "vid_rec1", "effect": "blur", "blur_level": "strong"},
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
        time.sleep(0.2)
    assert final_payload and final_payload["status"] == "completed"
    output_video_id = final_payload["output_video_id"]

    # Wipe in-memory dicts to simulate Render instance restart
    proc_svc._jobs.clear()
    video_svc._records.clear()

    recovered = client.get(f"/api/processing/{job_id}")
    assert recovered.status_code == 200
    assert recovered.json()["status"] == "completed"
    assert recovered.json()["output_video_id"] == output_video_id

    latest_for_vid = client.get("/api/processing/video/vid_rec1/latest")
    assert latest_for_vid.status_code == 200
    assert latest_for_vid.json()["job_id"] == job_id

    vid_detail = client.get(f"/api/videos/{output_video_id}")
    assert vid_detail.status_code == 200
    assert vid_detail.json()["video_id"] == output_video_id

    # 2. Simulate Render restart while another job was actively PROCESSING in B2 state
    interrupted_job_id = "job_interrupted_99"
    proc_svc.storage.put_json_object(
        proc_svc._job_state_key(interrupted_job_id),
        {
            "job_id": interrupted_job_id,
            "job_type": "video_effect",
            "status": "processing",
            "stage": "processing",
            "progress": 42,
            "message": "Processing video frames (40%)...",
            "video_id": "vid_rec1",
            "effect_applied": "blur",
            "blur_level": "light",
            "blur_strength": 21,
            "background_image_key": None,
            "created_at": "2026-12-16T10:00:00+00:00",
            "updated_at": "2026-12-16T10:00:10+00:00",
        },
    )

    interrupted_resp = client.get(f"/api/processing/{interrupted_job_id}")
    assert interrupted_resp.status_code == 200
    payload = interrupted_resp.json()
    assert payload["status"] == "failed"
    assert payload["stage"] == "interrupted"
    assert payload["interrupted"] is True
    assert payload["can_retry_from_source"] is True
    assert payload["blur_level"] == "light"

    # Retry cleanly restarts processing from preserved source video & settings
    retry_resp = client.post(f"/api/processing/{interrupted_job_id}/retry")
    assert retry_resp.status_code == 202
    new_job_id = retry_resp.json()["job_id"]
    assert new_job_id != interrupted_job_id
    assert retry_resp.json()["blur_level"] == "light"
    assert retry_resp.json()["blur_strength"] == 21

    for _ in range(60):
        poll = client.get(f"/api/processing/{new_job_id}")
        if poll.json()["status"] in ("completed", "failed"):
            break
        time.sleep(0.2)
    assert client.get(f"/api/processing/{new_job_id}").json()["status"] == "completed"


def test_full_workspace_reset_b2_multipart_and_prefix_isolation(test_context):
    client = test_context["client"]
    objects = test_context["objects"]
    video_svc = test_context["video_svc"]
    proc_svc = test_context["proc_svc"]
    settings = test_context["settings"]
    sample_video = test_context["sample_video"]

    # Seed app-managed prefixes + open multipart upload + temp dir + unrelated bucket prefix
    objects["uploads/vid_r1/original.mp4"] = {
        "size": sample_video.stat().st_size,
        "content_type": "video/mp4",
        "local_fixture": str(sample_video),
    }
    objects["uploads/backgrounds/bg_r1/background.png"] = {"size": 128, "content_type": "image/png"}
    objects["processed/job_r1/output.mp4"] = {"size": 256, "content_type": "video/mp4"}
    objects["thumbnails/thumb_r1/frame.jpg"] = {"size": 64, "content_type": "image/jpeg"}
    objects["temporary/scratch/part.tmp"] = {"size": 32, "content_type": "application/octet-stream"}
    objects["unrelated-app/archive.mp4"] = {"size": 999, "content_type": "video/mp4"}

    video_svc.save_record(
        VideoRecord(
            video_id="vid_r1",
            object_key="uploads/vid_r1/original.mp4",
            filename="sample.mp4",
            download_filename="sample.mp4",
            content_type="video/mp4",
            size_bytes=sample_video.stat().st_size,
        )
    )
    proc_svc.create_job("video_effect", "vid_r1", "Queued")

    # Open incomplete multipart upload
    mpu_resp = client.post(
        "/api/uploads/multipart/init",
        json={
            "filename": "unfinished.mp4",
            "content_type": "video/mp4",
            "size_bytes": 20 * 1024 * 1024,
            "asset_kind": "video",
        },
    )
    assert mpu_resp.status_code == 200

    # Local temp artifact
    temp_dir = settings.TEMP_DIR / "jobs" / "job_r1"
    temp_dir.mkdir(parents=True, exist_ok=True)
    (temp_dir / "temp.mp4").write_bytes(b"temp")

    reset_resp = client.post("/api/workspace/reset")
    assert reset_resp.status_code == 200
    data = reset_resp.json()
    assert data["reset"] is True
    assert data["aborted_multipart_count"] >= 1
    assert data["cleaned_job_count"] >= 1
    assert data["cleaned_video_count"] >= 1

    # App-managed prefixes are gone; unrelated prefix remains intact
    for app_key in (
        "uploads/vid_r1/original.mp4",
        "uploads/backgrounds/bg_r1/background.png",
        "processed/job_r1/output.mp4",
        "thumbnails/thumb_r1/frame.jpg",
        "temporary/scratch/part.tmp",
    ):
        assert app_key not in objects
    assert "unrelated-app/archive.mp4" in objects
    assert not temp_dir.exists()
    assert client.get("/api/videos/vid_r1").status_code == 404


def test_workspace_reset_partial_failure_and_worker_fencing(test_context, monkeypatch):
    client = test_context["client"]
    objects = test_context["objects"]
    proc_svc = test_context["proc_svc"]
    video_svc = test_context["video_svc"]
    storage = test_context["storage"]
    sample_video = test_context["sample_video"]

    objects["uploads/vid_pf/original.mp4"] = {"size": 256, "content_type": "video/mp4"}
    video_svc.save_record(
        VideoRecord(
            video_id="vid_pf",
            object_key="uploads/vid_pf/original.mp4",
            filename="pf.mp4",
            download_filename="pf.mp4",
            content_type="video/mp4",
            size_bytes=256,
        )
    )

    real_purge = storage.purge_prefixes_completely

    def partial_fail_purge(*args, **kwargs):
        return {
            "deleted_keys": [],
            "failed": [{"object_key": "uploads/vid_pf/original.mp4", "error": "Transient S3 error"}],
            "failed_keys": ["uploads/vid_pf/original.mp4"],
            "aborted_multipart_count": 0,
            "failed_multipart": [],
            "permission_denied": False,
        }

    monkeypatch.setattr(storage, "purge_prefixes_completely", partial_fail_purge)
    fail_resp = client.post("/api/workspace/reset")
    assert fail_resp.status_code == 502
    assert fail_resp.json()["reset"] is False
    assert "uploads/vid_pf/original.mp4" in fail_resp.json()["failed_keys"]
    # Existing record preserved until cleanup succeeds
    assert "uploads/vid_pf/original.mp4" in objects

    # Restore purge and verify retry succeeds
    monkeypatch.setattr(storage, "purge_prefixes_completely", real_purge)
    retry_resp = client.post("/api/workspace/reset")
    assert retry_resp.status_code == 200
    assert retry_resp.json()["reset"] is True
    assert "uploads/vid_pf/original.mp4" not in objects

    # Verify generation fence stops a stale worker from uploading outputs after reset
    stale_job = proc_svc.create_job("video_effect", "vid_stale", "Queued")
    stale_dir = test_context["settings"].TEMP_DIR / "jobs" / stale_job.job_id
    stale_dir.mkdir(parents=True, exist_ok=True)
    local_out = stale_dir / "out.mp4"
    local_out.write_bytes(sample_video.read_bytes())

    client.post("/api/workspace/reset")
    try:
        proc_svc.upload_and_finalize_output(
            job_id=stale_job.job_id,
            job_dir=stale_dir,
            source_record=VideoRecord(
                video_id="vid_stale",
                object_key="uploads/vid_stale/original.mp4",
                filename="sample.mp4",
                download_filename="sample.mp4",
                content_type="video/mp4",
                size_bytes=128,
            ),
            local_output=local_out,
            output_key=f"processed/{stale_job.job_id}/output.mp4",
            effect_applied="blur",
            prefix_type="processed",
            upload_message="Uploading...",
            completed_message="Done",
        )
        assert False, "Expected WorkspaceResetCancelledError for fenced worker"
    except Exception as exc:
        assert "reset" in str(exc).lower()
    assert f"processed/{stale_job.job_id}/output.mp4" not in objects

    # Verify starting new upload/processing returns 409 Conflict during active reset
    proc_svc._resetting = True
    video_svc.begin_reset()
    try:
        presign_blocked = client.post(
            "/api/uploads/presign",
            json={
                "filename": "blocked.mp4",
                "content_type": "video/mp4",
                "size_bytes": 1024,
                "asset_kind": "video",
            },
        )
        assert presign_blocked.status_code == 409
    finally:
        video_svc.end_reset()
        proc_svc._resetting = False
