import io
import json
import time
import urllib.error
from pathlib import Path
from unittest.mock import patch

from core.pipeline import (
    compose_broll_video,
    compose_mixed_media_video,
    download_stock_clip,
    resolve_placement_overlaps,
)
from core.stock import _pixabay_get_json
from core.video_io import process_video, validate_video_file
from services.video_service import VideoRecord


def _seed_sample_video(test_context, video_id: str = "vid_deliv", filename: str = "sample.mp4"):
    objects = test_context["objects"]
    video_svc = test_context["video_svc"]
    sample_video = test_context["sample_video"]
    key = f"uploads/{video_id}/{filename}"
    objects[key] = {
        "size": sample_video.stat().st_size,
        "content_type": "video/mp4",
        "local_fixture": str(sample_video),
    }
    video_svc.save_record(
        VideoRecord(
            video_id=video_id,
            object_key=key,
            filename=filename,
            download_filename=filename,
            content_type="video/mp4",
            size_bytes=sample_video.stat().st_size,
        )
    )
    return key


def test_stream_and_download_range_endpoints_support_head_200_206_and_416(test_context):
    client = test_context["client"]
    objects = test_context["objects"]
    _seed_sample_video(test_context, video_id="vid_stream_ok")

    start_resp = client.post(
        "/api/processing/start",
        json={"video_id": "vid_stream_ok", "effect": "blur", "blur_level": "light"},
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
        time.sleep(0.1)

    assert final_payload is not None
    assert final_payload["status"] == "completed", final_payload
    assert final_payload["rendering_completed"] is True
    assert final_payload["output_persisted"] is True
    assert final_payload["preview_available"] is True
    assert final_payload["download_available"] is True
    assert final_payload["delivery_error"] is None

    out_id = final_payload["output_video_id"]
    assert out_id
    output_key = f"processed/{job_id}/output.mp4"
    expected_bytes = objects[output_key]["bytes"]
    total_size = len(expected_bytes)
    assert total_size > 1000

    detail_resp = client.get(f"/api/videos/{out_id}")
    assert detail_resp.status_code == 200
    detail = detail_resp.json()
    assert detail["stream_path"] == f"/api/videos/{out_id}/stream"
    assert detail["download_path"] == f"/api/videos/{out_id}/download/file"
    assert detail["preview_available"] is True
    assert detail["download_available"] is True
    assert detail["size_bytes"] == total_size

    head_resp = client.head(f"/api/videos/{out_id}/stream")
    assert head_resp.status_code == 200
    assert head_resp.headers["accept-ranges"] == "bytes"
    assert int(head_resp.headers["content-length"]) == total_size
    assert head_resp.headers["content-type"] == "video/mp4"

    full_stream = client.get(f"/api/videos/{out_id}/stream")
    assert full_stream.status_code == 200
    assert full_stream.headers["accept-ranges"] == "bytes"
    assert len(full_stream.content) == total_size
    assert full_stream.content == expected_bytes

    partial_resp = client.get(
        f"/api/videos/{out_id}/stream",
        headers={"Range": "bytes=0-99"},
    )
    assert partial_resp.status_code == 206
    assert partial_resp.headers["content-range"] == f"bytes 0-99/{total_size}"
    assert int(partial_resp.headers["content-length"]) == 100
    assert partial_resp.content == expected_bytes[:100]

    suffix_resp = client.get(
        f"/api/videos/{out_id}/stream",
        headers={"Range": "bytes=-64"},
    )
    assert suffix_resp.status_code == 206
    assert suffix_resp.headers["content-range"] == f"bytes {total_size - 64}-{total_size - 1}/{total_size}"
    assert suffix_resp.content == expected_bytes[-64:]

    bad_range = client.get(
        f"/api/videos/{out_id}/stream",
        headers={"Range": f"bytes={total_size + 500}-"},
    )
    assert bad_range.status_code == 416
    assert bad_range.headers["content-range"] == f"bytes */{total_size}"

    dl_meta = client.get(f"/api/videos/{out_id}/download")
    assert dl_meta.status_code == 200
    assert dl_meta.json()["download_path"] == f"/api/videos/{out_id}/download/file"
    assert dl_meta.json()["size_bytes"] == total_size

    dl_file = client.get(f"/api/videos/{out_id}/download/file")
    assert dl_file.status_code == 200
    assert 'attachment; filename="processed_sample.mp4"' in dl_file.headers["content-disposition"]
    assert dl_file.content == expected_bytes

    dl_partial = client.get(
        f"/api/videos/{out_id}/download/file",
        headers={"Range": "bytes=0-49"},
    )
    assert dl_partial.status_code == 206
    assert dl_partial.content == expected_bytes[:50]


def test_missing_b2_object_marks_delivery_unavailable_and_returns_404(test_context):
    client = test_context["client"]
    objects = test_context["objects"]
    proc_svc = test_context["proc_svc"]
    _seed_sample_video(test_context, video_id="vid_missing_b2")

    start_resp = client.post(
        "/api/processing/start",
        json={"video_id": "vid_missing_b2", "effect": "blur", "blur_level": "light"},
    )
    job_id = start_resp.json()["job_id"]

    final_payload = None
    for _ in range(60):
        poll = client.get(f"/api/processing/{job_id}")
        final_payload = poll.json()
        if final_payload["status"] in ("completed", "failed"):
            break
        time.sleep(0.1)

    assert final_payload is not None
    assert final_payload["status"] == "completed"
    out_id = final_payload["output_video_id"]

    # Simulate object missing or expired from B2 bucket
    objects.pop(f"processed/{job_id}/output.mp4", None)

    assert client.get(f"/api/videos/{out_id}").status_code == 404
    assert client.get(f"/api/videos/{out_id}/download").status_code == 404
    assert client.get(f"/api/videos/{out_id}/stream").status_code == 404
    assert client.get(f"/api/videos/{out_id}/download/file").status_code == 404

    # Re-hydrating job state from B2 metadata detects missing output object truthfully
    with proc_svc._lock:
        proc_svc._jobs.clear()
    hydrated_resp = client.get(f"/api/processing/{job_id}")
    assert hydrated_resp.status_code == 200
    hydrated = hydrated_resp.json()
    assert hydrated["rendering_completed"] is True
    assert hydrated["output_persisted"] is False
    assert hydrated["preview_available"] is False
    assert hydrated["download_available"] is False
    assert hydrated["delivery_error"]


def test_output_validation_rejects_corrupt_video_before_marking_completed(test_context, monkeypatch):
    client = test_context["client"]
    objects = test_context["objects"]
    _seed_sample_video(test_context, video_id="vid_corrupt_out")

    def fake_corrupt_process(input_path, output_path, **kwargs):
        output_path.parent.mkdir(parents=True, exist_ok=True)
        output_path.write_bytes(b"NOT_A_VALID_MP4_CONTAINER")
        return output_path

    monkeypatch.setattr("services.processing_service.process_video", fake_corrupt_process)

    start_resp = client.post(
        "/api/processing/start",
        json={"video_id": "vid_corrupt_out", "effect": "blur", "blur_level": "light"},
    )
    job_id = start_resp.json()["job_id"]

    final_payload = None
    for _ in range(40):
        poll = client.get(f"/api/processing/{job_id}")
        final_payload = poll.json()
        if final_payload["status"] in ("completed", "failed"):
            break
        time.sleep(0.1)

    assert final_payload is not None
    assert final_payload["status"] == "failed"
    assert final_payload["output_video_id"] is None
    assert final_payload["output_persisted"] is False
    assert f"processed/{job_id}/output.mp4" not in objects


def test_pixabay_retries_429_and_clip_downloader_rejects_corrupt_files(test_context, tmp_path):
    sample_bytes = test_context["sample_video"].read_bytes()
    attempts = {"count": 0}

    class _Resp:
        def __init__(self, body: bytes, ctype: str = "application/json", length: int | None = None):
            self._buf = io.BytesIO(body)
            self.headers = {"Content-Type": ctype}
            if length is not None:
                self.headers["Content-Length"] = str(length)

        def read(self, n=-1):
            return self._buf.read(n)

        def __enter__(self):
            return self

        def __exit__(self, *args):
            return False

    def fake_urlopen(req, timeout=12):
        url = req.full_url
        if "pixabay.com/api/" in url:
            attempts["count"] += 1
            if attempts["count"] == 1:
                raise urllib.error.HTTPError(
                    url, 429, "Too Many Requests", {"Retry-After": "0"}, io.BytesIO(b"rate limit")
                )
            return _Resp(json.dumps({"hits": []}).encode("utf-8"))
        if "corrupt.mp4" in url:
            return _Resp(b"x" * 2048, ctype="video/mp4", length=2048)
        return _Resp(sample_bytes, ctype="video/mp4", length=len(sample_bytes))

    with patch("core.stock.urllib.request.urlopen", side_effect=fake_urlopen):
        data = _pixabay_get_json("https://pixabay.com/api/?q=coffee", retry_backoff_seconds=0.01)
        assert data == {"hits": []}
        assert attempts["count"] == 2

    with patch("core.pipeline.urllib.request.urlopen", side_effect=fake_urlopen):
        clip_path = download_stock_clip(
            {
                "id": 999,
                "download_url": "https://cdn.example.com/corrupt.mp4",
                "preview_url": "https://cdn.example.com/valid.mp4",
            },
            tmp_path / "dl",
        )
        assert clip_path.exists()
        meta = validate_video_file(clip_path, check_decode=True)
        assert meta["width"] > 0 and meta["duration"] > 0


def test_real_ffmpeg_processing_broll_and_combined_combinations(test_context, tmp_path):
    sample_video = test_context["sample_video"]
    assert sample_video.exists()

    # 1. Face Blurring only
    blurred = tmp_path / "blurred_only.mp4"
    process_video(sample_video, blurred, effect="blur", blur_strength=21)
    blur_meta = validate_video_file(blurred, check_decode=True)
    assert blur_meta["codec"] == "h264"
    assert blur_meta["pix_fmt"] == "yuv420p"
    assert blur_meta["has_faststart"] is True

    # 2. AI B-roll only (one valid stock clip + one broken asset skipped cleanly)
    broll_only = tmp_path / "broll_only.mp4"
    compose_broll_video(
        sample_video,
        [
            {"clip": {"id": 1, "local_path": str(sample_video), "media_type": "video"}, "start": 0.2, "end": 1.0},
            {"clip": {"id": 2, "download_url": "https://invalid.example.invalid/missing.mp4", "media_type": "video"}, "start": 1.1, "end": 1.8},
        ],
        broll_only,
        tmp_path / "broll_clips",
    )
    broll_meta = validate_video_file(broll_only, check_decode=True)
    assert broll_meta["has_faststart"] is True
    assert broll_meta["duration"] > 0.5

    # 3. Face Blurring + AI B-roll combined & Mixed-media sequence with Intro Card
    combined = tmp_path / "combined_blur_broll.mp4"
    compose_broll_video(
        blurred,
        [{"clip": {"id": 3, "local_path": str(sample_video), "media_type": "video"}, "start": 0.1, "end": 0.9}],
        combined,
        tmp_path / "combined_clips",
    )
    combined_meta = validate_video_file(combined, check_decode=True)
    assert combined_meta["codec"] == "h264"
    assert combined_meta["has_faststart"] is True

    mixed = tmp_path / "combined_mixed.mp4"
    compose_mixed_media_video(
        blurred,
        [
            {
                "segment_id": "intro_card_main",
                "segment_type": "intro_card",
                "order": 0,
                "title": "Coffee Guide",
                "subtitle": "Filtered & Blurred",
                "duration": 1.2,
                "background_color": "#14151F",
            },
            {
                "segment_id": "orig_main",
                "segment_type": "original_video",
                "order": 1,
                "start_time": 0.0,
                "duration": 1.5,
            },
            {
                "segment_id": "stock_main",
                "segment_type": "stock_video",
                "order": 2,
                "local_path": str(sample_video),
                "duration": 1.2,
            },
        ],
        mixed,
        tmp_path / "mixed_clips",
    )
    mixed_meta = validate_video_file(mixed, check_decode=True)
    assert mixed_meta["has_faststart"] is True
    assert mixed_meta["duration"] >= 3.0

    # 4. Passthrough without face blur or B-roll (Disabled/Disabled combination)
    passthrough = tmp_path / "passthrough.mp4"
    process_video(sample_video, passthrough, effect="none")
    pt_meta = validate_video_file(passthrough, check_decode=True)
    assert pt_meta["codec"] == "h264"
    assert pt_meta["has_faststart"] is True


def test_corrupt_source_rejection_timeline_bounds_and_incomplete_delivery_guard(test_context, tmp_path):
    import pytest
    from core.stock import calculate_clip_placements
    from services.processing_service import JobStatus

    client = test_context["client"]
    proc_svc = test_context["proc_svc"]
    video_svc = test_context["video_svc"]
    objects = test_context["objects"]

    # 1. Corrupt source video rejected cleanly before B-roll asset downloads run
    bad_src = tmp_path / "corrupt_src.mp4"
    bad_src.write_bytes(b"corrupt_not_mp4")
    with pytest.raises((ValueError, RuntimeError)):
        compose_broll_video(
            bad_src,
            [{"clip": {"id": 1, "local_path": str(test_context["sample_video"])}, "start": 0.0, "end": 1.0}],
            tmp_path / "should_not_exist.mp4",
            tmp_path / "clips",
        )

    # 2. Overlapping & out-of-bounds B-roll placements stay bounded strictly within [0, total_duration]
    overlapped = resolve_placement_overlaps(
        [
            {"clip": {"id": 1}, "start": 0.0, "end": 2.0},
            {"clip": {"id": 2}, "start": 0.0, "end": 2.0},
            {"clip": {"id": 3}, "start": 1.95, "end": 4.0},
        ],
        total_duration=2.0,
    )
    assert len(overlapped) == 3
    for idx, p in enumerate(overlapped):
        assert 0.0 <= p["start"] < p["end"] <= 2.0
        if idx > 0:
            assert p["start"] >= overlapped[idx - 1]["end"] - 0.01

    placements = calculate_clip_placements(
        [{"id": 10, "keyword": "coffee", "duration": 4.0}, {"id": 11, "keyword": "coffee", "duration": 4.0}],
        [{"start": 0.0, "end": 2.0, "text": "Fresh coffee beans"}],
        total_duration=2.0,
    )
    assert len(placements) == 2
    assert placements[0]["end"] <= placements[1]["start"]

    # 3. Incomplete output job cannot be delivered via /download or /stream
    vid_id = "vid_incomp_out"
    obj_key = "processed/job_incomp/output.mp4"
    objects[obj_key] = {"size": 1024, "content_type": "video/mp4", "bytes": b"placeholder"}
    video_svc.save_record(
        VideoRecord(
            video_id=vid_id,
            object_key=obj_key,
            filename="processed_sample.mp4",
            download_filename="processed_sample.mp4",
            content_type="video/mp4",
            size_bytes=1024,
            is_processed=True,
        )
    )
    job = proc_svc.create_job("video_effect", "vid_src_any", "Uploading...")
    proc_svc.update_job(
        job.job_id,
        status=JobStatus.PROCESSING,
        stage="uploading",
        output_video_id=vid_id,
        output_persisted=False,
    )

    assert client.get(f"/api/videos/{vid_id}/download").status_code == 409
    assert client.get(f"/api/videos/{vid_id}/download/file").status_code == 409
    assert client.get(f"/api/videos/{vid_id}/stream").status_code == 409


def test_pixabay_tier_selection_and_oversized_download_fallback(test_context, tmp_path):
    from core.stock import _select_pixabay_render_stream

    # Prefers 1080p small stream (7.2 MB) over 4K large (211 MB)
    chosen_small = _select_pixabay_render_stream(
        {
            "large": {"url": "https://cdn.pixabay.com/2160.mp4", "width": 3840, "height": 2160, "size": 94_000_000},
            "medium": {"url": "https://cdn.pixabay.com/1440.mp4", "width": 2560, "height": 1440, "size": 51_000_000},
            "small": {"url": "https://cdn.pixabay.com/1080.mp4", "width": 1920, "height": 1080, "size": 32_000_000},
            "tiny": {"url": "https://cdn.pixabay.com/720.mp4", "width": 1280, "height": 720, "size": 11_000_000},
        }
    )
    assert chosen_small["url"] == "https://cdn.pixabay.com/1080.mp4"

    # When even small is >45 MB (e.g. 75 MB vertical 1080p), selects tiny (22 MB)
    chosen_tiny = _select_pixabay_render_stream(
        {
            "large": {"url": "https://cdn.pixabay.com/large.mp4", "width": 2160, "height": 3840, "size": 211_672_535},
            "small": {"url": "https://cdn.pixabay.com/small.mp4", "width": 1080, "height": 1920, "size": 75_579_502},
            "tiny": {"url": "https://cdn.pixabay.com/tiny.mp4", "width": 720, "height": 1280, "size": 22_177_602},
        }
    )
    assert chosen_tiny["url"] == "https://cdn.pixabay.com/tiny.mp4"

    # Oversized Content-Length on primary URL automatically falls back to preview_url
    sample_bytes = test_context["sample_video"].read_bytes()

    class _FakeResp:
        def __init__(self, body: bytes, length: int):
            self._buf = io.BytesIO(body)
            self.headers = {"Content-Type": "video/mp4", "Content-Length": str(length)}

        def read(self, n=-1):
            return self._buf.read(n)

        def __enter__(self):
            return self

        def __exit__(self, *args):
            return False

    def fake_urlopen(req, timeout=45):
        if "huge_4k.mp4" in req.full_url:
            return _FakeResp(b"", 211_672_535)
        return _FakeResp(sample_bytes, len(sample_bytes))

    with patch("core.pipeline.urllib.request.urlopen", side_effect=fake_urlopen):
        clip_path = download_stock_clip(
            {
                "id": 777,
                "download_url": "https://cdn.pixabay.com/huge_4k.mp4",
                "preview_url": "https://cdn.pixabay.com/safe_tiny.mp4",
            },
            tmp_path / "fallback_dl",
        )
        assert clip_path.exists()
        assert clip_path.stat().st_size == len(sample_bytes)
