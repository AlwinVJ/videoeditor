import time
from unittest.mock import patch

from services.video_service import VideoRecord


def test_transcription_keywords_stock_and_compose_pipeline(test_context):
    client = test_context["client"]
    objects = test_context["objects"]
    video_svc = test_context["video_svc"]
    settings = test_context["settings"]
    sample_video = test_context["sample_video"]

    key = "uploads/vid_broll/original.mp4"
    objects[key] = {
        "size": sample_video.stat().st_size,
        "content_type": "video/mp4",
        "local_fixture": str(sample_video),
    }
    video_svc.save_record(
        VideoRecord(
            video_id="vid_broll",
            object_key=key,
            filename="sample.mp4",
            download_filename="sample.mp4",
            content_type="video/mp4",
            size_bytes=sample_video.stat().st_size,
        )
    )

    mock_segments = [
        {"start": 0.0, "end": 1.2, "text": "Typing on a laptop in a modern office."}
    ]

    with patch("services.transcription_service.transcribe_video", return_value=mock_segments):
        tr_start = client.post("/api/broll/transcribe", json={"video_id": "vid_broll"})
        assert tr_start.status_code == 202
        tr_job_id = tr_start.json()["job_id"]

        tr_status = None
        for _ in range(30):
            tr_status = client.get(f"/api/broll/{tr_job_id}").json()
            if tr_status["status"] in ("completed", "failed"):
                break
            time.sleep(0.1)

    assert tr_status["status"] == "completed"
    assert tr_status["segments"] == mock_segments
    assert not (settings.TEMP_DIR / "jobs" / tr_job_id).exists()

    with patch(
        "services.transcription_service.generate_keywords_from_transcript",
        return_value=["modern office", "laptop typing"],
    ):
        kw_resp = client.post("/api/broll/keywords", json={"transcript": mock_segments})
        assert kw_resp.status_code == 200
        assert kw_resp.json()["keywords"] == ["modern office", "laptop typing"]

    mock_clip = {
        "id": 501,
        "tags": "office, laptop",
        "duration": 5,
        "duration_formatted": "00:05",
        "width": 640,
        "height": 360,
        "resolution": "640x360",
        "thumbnail_url": "https://cdn.pixabay.com/thumb.jpg",
        "preview_url": "https://cdn.pixabay.com/prev.mp4",
        "download_url": str(sample_video.resolve()),
        "page_url": "https://pixabay.com/videos/501/",
        "user": "tester",
        "keyword": "modern office",
    }

    with patch("services.transcription_service.search_stock_footage", return_value=[mock_clip]):
        sug_resp = client.post(
            "/api/broll/stock/suggested",
            json={"keywords": ["modern office"], "transcript": mock_segments, "video_duration": 2.0},
        )
        assert sug_resp.status_code == 200
        assert sug_resp.json()["clips"][0]["source_type"] == "suggested"
        assert sug_resp.json()["clips"][0]["suggested_placement"] is not None

    with patch("services.transcription_service.search_pixabay_videos", return_value=[mock_clip]):
        man_resp = client.post(
            "/api/broll/stock/manual",
            json={"query": "coffee shop", "transcript": mock_segments, "video_duration": 2.0},
        )
        assert man_resp.status_code == 200
        assert man_resp.json()["clips"][0]["source_type"] == "manual"

    calc_resp = client.post(
        "/api/broll/placements/calculate",
        json={"clips": [mock_clip], "transcript": mock_segments, "video_duration": 2.0},
    )
    assert calc_resp.status_code == 200
    assert len(calc_resp.json()["placements"]) == 1

    compose_resp = client.post(
        "/api/broll/compose",
        json={
            "video_id": "vid_broll",
            "placements": [{"clip": mock_clip, "start": 0.0, "end": 1.0}],
        },
    )
    assert compose_resp.status_code == 202
    comp_job_id = compose_resp.json()["job_id"]

    comp_status = None
    for _ in range(60):
        comp_status = client.get(f"/api/broll/{comp_job_id}").json()
        if comp_status["status"] in ("completed", "failed"):
            break
        time.sleep(0.25)

    assert comp_status["status"] == "completed", comp_status
    assert comp_status["output_video_id"] is not None
    assert f"processed/{comp_job_id}/output.mp4" in objects
    assert not (settings.TEMP_DIR / "jobs" / comp_job_id).exists()


def test_stock_image_and_mixed_media_search(test_context):
    import json
    from core.stock import search_pixabay_images

    client = test_context["client"]

    fake_pixabay_image_payload = {
        "hits": [
            {
                "id": 9001,
                "tags": "ai, robotics, lab",
                "imageWidth": 1920,
                "imageHeight": 1080,
                "previewURL": "https://cdn.pixabay.com/photo/thumb_9001.jpg",
                "webformatURL": "https://cdn.pixabay.com/photo/web_9001.jpg",
                "largeImageURL": "https://cdn.pixabay.com/photo/large_9001.jpg",
                "pageURL": "https://pixabay.com/photos/ai-robotics-9001/",
                "user": "ai_creator",
            },
            {
                "id": 9002,
                "tags": "portrait robot",
                "imageWidth": 800,
                "imageHeight": 1200,
                "previewURL": "https://cdn.pixabay.com/photo/thumb_9002.jpg",
                "webformatURL": "https://cdn.pixabay.com/photo/web_9002.jpg",
                "largeImageURL": "https://cdn.pixabay.com/photo/large_9002.jpg",
                "pageURL": "https://pixabay.com/photos/robot-9002/",
                "user": "robo_art",
            },
        ]
    }

    class _FakeHttpResp:
        def __init__(self, payload: dict):
            self._data = json.dumps(payload).encode("utf-8")

        def read(self):
            return self._data

        def __enter__(self):
            return self

        def __exit__(self, *_args):
            return False

    with patch("core.stock.urllib.request.urlopen", return_value=_FakeHttpResp(fake_pixabay_image_payload)):
        imgs = search_pixabay_images("Artificial Intelligence", api_key="test_pixabay_key", per_page=6)
    assert len(imgs) == 2
    assert imgs[0]["media_type"] == "image"
    assert imgs[0]["orientation"] == "landscape"
    assert imgs[0]["attribution"] == "Pixabay • ai_creator"
    assert imgs[1]["orientation"] == "portrait"

    mock_video = {
        "id": 701,
        "media_type": "video",
        "tags": "coding",
        "duration": 6,
        "duration_formatted": "00:06",
        "width": 1280,
        "height": 720,
        "resolution": "1280×720",
        "orientation": "landscape",
        "thumbnail_url": "https://cdn.pixabay.com/v701.jpg",
        "preview_url": "https://cdn.pixabay.com/v701.mp4",
        "download_url": "https://cdn.pixabay.com/v701_hd.mp4",
        "page_url": "https://pixabay.com/videos/701/",
        "user": "vid_creator",
        "provider": "pixabay",
        "attribution": "Pixabay • vid_creator",
        "keyword": "Robotics",
    }

    with (
        patch("services.transcription_service.search_pixabay_videos", return_value=[mock_video]),
        patch("services.transcription_service.search_pixabay_images", return_value=imgs),
        patch("services.transcription_service.search_stock_images", return_value=imgs),
    ):
        resp_all = client.get("/api/broll/search", params={"query": "Robotics", "media_type": "all", "per_page": 6})
        assert resp_all.status_code == 200
        clips_all = resp_all.json()["clips"]
        assert any(c["media_type"] == "video" for c in clips_all)
        assert any(c["media_type"] == "image" for c in clips_all)

        resp_img = client.post(
            "/api/broll/stock/suggested",
            json={"keywords": ["Robotics"], "media_type": "image", "max_results": 6},
        )
        assert resp_img.status_code == 200
        assert all(c["media_type"] == "image" for c in resp_img.json()["clips"])


def test_mixed_media_timeline_validation_and_ordering(test_context):
    client = test_context["client"]
    video_svc = test_context["video_svc"]
    sample_video = test_context["sample_video"]

    video_svc.save_record(
        VideoRecord(
            video_id="vid_timeline",
            object_key="uploads/vid_timeline/original.mp4",
            filename="sample.mp4",
            download_filename="sample.mp4",
            content_type="video/mp4",
            size_bytes=sample_video.stat().st_size,
            metadata={"width": 640, "height": 360, "fps": 24.0, "total_frames": 48, "duration": 2.0},
        )
    )

    resp = client.post(
        "/api/broll/timeline",
        json={
            "video_id": "vid_timeline",
            "intro": {
                "enabled": True,
                "title": "Introduction to AI",
                "subtitle": "Key concepts",
                "duration": 3.0,
                "image_url": "https://cdn.pixabay.com/intro.jpg",
            },
            "outro": {
                "enabled": True,
                "title": "Thank You for Watching",
                "subtitle": "Like, Share & Subscribe",
                "duration": 2.5,
            },
            "segments": [
                {
                    "segment_id": "seg_orig_1",
                    "segment_type": "original_video",
                    "order": 0,
                    "start_time": 0.0,
                    "duration": 1.0,
                },
                {
                    "segment_id": "seg_img_1",
                    "segment_type": "stock_image",
                    "order": 1,
                    "source_asset_id": "9001",
                    "source_url": "https://cdn.pixabay.com/ai.jpg",
                    "duration": 2.5,
                    "fit_mode": "contain",
                },
                {
                    "segment_id": "seg_orig_2",
                    "segment_type": "original_video",
                    "order": 2,
                    "start_time": 1.0,
                    "duration": 1.0,
                },
            ],
        },
    )
    assert resp.status_code == 200, resp.text
    data = resp.json()
    assert data["segment_count"] == 5
    assert [s["segment_type"] for s in data["segments"]] == [
        "intro_card",
        "original_video",
        "stock_image",
        "original_video",
        "thank_you_card",
    ]
    assert data["total_duration"] == 10.0
    assert data["segments"][0]["timeline_start"] == 0.0
    assert data["segments"][-1]["timeline_end"] == 10.0

    # Reject missing intro title when enabled, empty timeline, and missing stock URL
    bad_intro = client.post(
        "/api/broll/timeline",
        json={"video_id": "vid_timeline", "intro": {"enabled": True, "title": "   ", "duration": 3.0}, "segments": []},
    )
    assert bad_intro.status_code == 400

    bad_stock = client.post(
        "/api/broll/timeline",
        json={
            "video_id": "vid_timeline",
            "segments": [{"segment_id": "s1", "segment_type": "stock_image", "duration": 3.0}],
        },
    )
    assert bad_stock.status_code == 400


def test_mixed_media_ffmpeg_composition_end_to_end(test_context, tmp_path):
    from PIL import Image
    from core.audio import has_audio_stream
    from core.pipeline import get_image_metadata, render_title_card_image
    from core.video_io import get_video_metadata

    client = test_context["client"]
    objects = test_context["objects"]
    video_svc = test_context["video_svc"]
    settings = test_context["settings"]
    sample_video = test_context["sample_video"]

    # Create local landscape + portrait stock test images (mocked external assets)
    img_landscape = tmp_path / "stock_landscape.jpg"
    Image.new("RGB", (800, 450), (30, 110, 200)).save(img_landscape, format="JPEG")
    img_portrait = tmp_path / "stock_portrait.png"
    Image.new("RGB", (400, 800), (200, 90, 50)).save(img_portrait, format="PNG")

    meta_img = get_image_metadata(img_portrait)
    assert meta_img["width"] == 400 and meta_img["height"] == 800

    card_preview = render_title_card_image(
        title="Introduction to AI",
        subtitle="Neural Networks",
        width=640,
        height=360,
        output_path=tmp_path / "card_test.png",
        background_image_path=img_landscape,
        fit_mode="cover",
        attribution="Pixabay • ai_creator",
    )
    assert card_preview.exists() and card_preview.stat().st_size > 0

    key = "uploads/vid_mix/original.mp4"
    objects[key] = {
        "size": sample_video.stat().st_size,
        "content_type": "video/mp4",
        "local_fixture": str(sample_video),
    }
    video_svc.save_record(
        VideoRecord(
            video_id="vid_mix",
            object_key=key,
            filename="sample.mp4",
            download_filename="sample.mp4",
            content_type="video/mp4",
            size_bytes=sample_video.stat().st_size,
            metadata={"width": 640, "height": 360, "fps": 24.0, "total_frames": 48, "duration": 2.0},
        )
    )

    # Compose Intro (1.5s) + Original[0..1s] + Stock Video (1.0s) + Stock Image (1.5s, contain) + Original[1..2s] + Outro (1.5s)
    # Total expected duration ~= 7.5s
    proc_resp = client.post(
        "/api/broll/process",
        json={
            "video_id": "vid_mix",
            "preserve_original_audio": True,
            "intro": {
                "enabled": True,
                "title": "Introduction to AI",
                "subtitle": "Foundations",
                "duration": 1.5,
                "image_url": str(img_landscape.resolve()),
                "fit_mode": "cover",
            },
            "outro": {
                "enabled": True,
                "title": "Thank You for Watching",
                "subtitle": "Like, Share & Subscribe",
                "duration": 1.5,
            },
            "segments": [
                {
                    "segment_id": "orig_1",
                    "segment_type": "original_video",
                    "order": 0,
                    "start_time": 0.0,
                    "duration": 1.0,
                },
                {
                    "segment_id": "sv_1",
                    "segment_type": "stock_video",
                    "order": 1,
                    "source_asset_id": "501",
                    "source_url": str(sample_video.resolve()),
                    "duration": 1.0,
                    "fit_mode": "cover",
                },
                {
                    "segment_id": "si_1",
                    "segment_type": "stock_image",
                    "order": 2,
                    "source_asset_id": "9002",
                    "source_url": str(img_portrait.resolve()),
                    "duration": 1.5,
                    "fit_mode": "contain",
                    "transition": "fade",
                },
                {
                    "segment_id": "orig_2",
                    "segment_type": "original_video",
                    "order": 3,
                    "start_time": 1.0,
                    "duration": 1.0,
                },
            ],
        },
    )
    assert proc_resp.status_code == 202, proc_resp.text
    job_id = proc_resp.json()["job_id"]

    final = None
    for _ in range(90):
        final = client.get(f"/api/broll/{job_id}").json()
        if final["status"] in ("completed", "failed"):
            break
        time.sleep(0.25)

    assert final is not None and final["status"] == "completed", final
    assert final["output_video_id"] is not None
    output_key = f"processed/{job_id}/output.mp4"
    assert output_key in objects
    rendered_bytes = objects[output_key]["bytes"]
    assert len(rendered_bytes) > 0

    rendered_file = tmp_path / "final_mixed_media.mp4"
    rendered_file.write_bytes(rendered_bytes)
    out_meta = get_video_metadata(rendered_file)
    assert out_meta["width"] == 640 and out_meta["height"] == 360
    assert 6.5 <= out_meta["duration"] <= 8.5
    if has_audio_stream(sample_video):
        assert has_audio_stream(rendered_file)

    assert not (settings.TEMP_DIR / "jobs" / job_id).exists()


def test_mixed_media_rejects_corrupt_and_missing_stock_assets(test_context, tmp_path):
    from core.pipeline import download_stock_image

    bad_img = tmp_path / "not_an_image.jpg"
    bad_img.write_bytes(b"<html>404 Not Found</html>")
    try:
        download_stock_image({"id": "bad1", "local_path": str(bad_img)}, tmp_path)
        assert False, "Expected ValueError for corrupt image"
    except ValueError:
        pass

    try:
        download_stock_image({"id": "missing1"}, tmp_path)
        assert False, "Expected ValueError for missing URL"
    except ValueError:
        pass

    # Verify fallback to thumbnail_url when primary Pixabay CDN URL returns HTTP 429
    from PIL import Image
    import urllib.error

    fallback_src = tmp_path / "thumb_fallback.jpg"
    Image.new("RGB", (320, 180), (40, 160, 90)).save(fallback_src, format="JPEG")

    def fake_stream(url, cached_path, label, timeout=45, min_cached_bytes=1024):
        if "rate_limited" in url:
            raise RuntimeError("Failed to download stock image (HTTP 429): Too Many Requests")
        cached_path.write_bytes(fallback_src.read_bytes())
        return cached_path

    with patch("core.pipeline._stream_download_url", side_effect=fake_stream):
        resolved = download_stock_image(
            {
                "id": "fb1",
                "download_url": "https://pixabay.com/get/rate_limited_1280.jpg",
                "thumbnail_url": "https://cdn.pixabay.com/photo/thumb_150.jpg",
            },
            tmp_path,
        )
        assert resolved.exists() and resolved.stat().st_size > 0
