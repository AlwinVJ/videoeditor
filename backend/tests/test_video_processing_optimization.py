import shutil
import subprocess
from pathlib import Path

import cv2
import numpy as np

from core.audio import get_ffmpeg_executable, has_audio_stream, probe_audio_stream
from core.effects import compute_blur_params
from core.video_io import get_video_metadata, process_video
from core.worker import VideoFrameSegmenter, initialize_worker, process_single_frame


def _make_person_like_frame(width: int = 640, height: int = 360) -> np.ndarray:
    """Create a deterministic frame with textured background and centered foreground figure."""
    yy, xx = np.mgrid[0:height, 0:width]
    frame = np.empty((height, width, 3), dtype=np.uint8)
    frame[..., 0] = ((xx * 255) // max(1, width)).astype(np.uint8)
    frame[..., 1] = (40 + (yy * 120) // max(1, height)).astype(np.uint8)
    frame[..., 2] = 75
    cv2.line(frame, (0, 60), (width, 60), (20, 20, 220), 6)
    cv2.ellipse(frame, (width // 2, int(height * 0.78)), (70, 95), 0, 0, 360, (145, 75, 45), -1)
    cv2.circle(frame, (width // 2, int(height * 0.38)), 38, (140, 175, 220), -1)
    return frame


def test_blur_params_always_produce_valid_odd_kernels():
    for width, height in [(320, 180), (640, 360), (1280, 720), (1920, 1080)]:
        for strength in [20, 21, 51, 100, 101]:
            bw, bh, k = compute_blur_params(width, height, strength)
            assert bw >= 16 and bh >= 16
            assert k >= 3 and k % 2 == 1


def test_segmenter_effects_quality_and_buffer_isolation(test_context):
    sample_video = test_context["sample_video"]
    cap = cv2.VideoCapture(str(sample_video))
    ret, frame = cap.read()
    cap.release()
    assert ret and frame is not None
    h, w = frame.shape[:2]

    # Blur (light, medium, strong)
    for strength in (21, 51, 101):
        seg = VideoFrameSegmenter(effect="blur", blur_strength=strength, frame_stride=2)
        out = seg.process_frame(frame)
        assert out.shape == (h, w, 3) and out.dtype == np.uint8
        seg.close()

    # White background sets outer corner to 255 while leaving output shape intact
    seg_white = VideoFrameSegmenter(effect="white", frame_stride=2)
    out1 = seg_white.process_frame(frame)
    out2 = seg_white.process_frame(frame)
    assert out1 is not out2, "Default process_frame() calls must not alias previous outputs"
    assert np.all(out1[0:10, 0:10] == 255)
    # Center silhouette stays non-white (foreground preserved)
    assert np.mean(out1[h // 2 - 20 : h // 2 + 20, w // 2 - 20 : w // 2 + 20]) < 245

    # Explicit preallocated output buffer reuse
    reusable_out = np.empty_like(frame)
    returned = seg_white.process_frame(frame, out=reusable_out)
    assert returned is reusable_out
    seg_white.close()

    # Background replacement
    bg = np.full((h, w, 3), (10, 180, 20), dtype=np.uint8)
    seg_replace = VideoFrameSegmenter(effect="replace", bg_image=bg, frame_stride=2)
    out_rep = seg_replace.process_frame(frame)
    assert np.all(out_rep[0:10, 0:10] == np.array([10, 180, 20], dtype=np.uint8))
    seg_replace.close()

    # Backward-compatible worker helpers
    initialize_worker("white", None, 51)
    single_out = process_single_frame(_make_person_like_frame())
    assert single_out.shape == (360, 640, 3) and single_out.dtype == np.uint8


def test_process_video_preserves_metadata_audio_and_handles_silent_clips(tmp_path, test_context):
    sample_video = test_context["sample_video"]
    orig_meta = get_video_metadata(sample_video)
    orig_has_audio = has_audio_stream(sample_video)

    # 1. Process sample.mp4 with blur and white effects
    for effect in ("blur", "white"):
        out_path = tmp_path / f"sample_{effect}.mp4"
        process_video(
            input_path=sample_video,
            output_path=out_path,
            effect=effect,
            blur_strength=51,
        )
        assert out_path.exists() and out_path.stat().st_size > 0
        out_meta = get_video_metadata(out_path)
        assert out_meta["width"] == orig_meta["width"]
        assert out_meta["height"] == orig_meta["height"]
        assert out_meta["total_frames"] == orig_meta["total_frames"]
        assert has_audio_stream(out_path) == orig_has_audio

    # 2. Verify AAC audio clip is probed as AAC and stream-copied cleanly
    aac_clip = tmp_path / "aac_clip.mp4"
    ffmpeg_path = get_ffmpeg_executable()
    subprocess.run(
        [
            ffmpeg_path,
            "-y",
            "-loglevel",
            "error",
            "-i",
            str(sample_video),
            "-f",
            "lavfi",
            "-t",
            "2.0",
            "-i",
            "sine=frequency=440:sample_rate=44100",
            "-c:v",
            "copy",
            "-c:a",
            "aac",
            "-shortest",
            str(aac_clip),
        ],
        check=True,
        capture_output=True,
    )
    has_a, is_aac = probe_audio_stream(aac_clip)
    assert has_a is True and is_aac is True

    aac_out = tmp_path / "aac_out.mp4"
    process_video(input_path=aac_clip, output_path=aac_out, effect="white")
    assert aac_out.exists() and aac_out.stat().st_size > 0
    assert has_audio_stream(aac_out) is True

    # 3. Verify silent video clip path omits audio safely
    silent_clip = tmp_path / "silent_clip.mp4"
    subprocess.run(
        [
            ffmpeg_path,
            "-y",
            "-loglevel",
            "error",
            "-i",
            str(sample_video),
            "-c:v",
            "copy",
            "-an",
            str(silent_clip),
        ],
        check=True,
        capture_output=True,
    )
    assert probe_audio_stream(silent_clip) == (False, False)

    silent_out = tmp_path / "silent_out.mp4"
    process_video(input_path=silent_clip, output_path=silent_out, effect="blur", blur_strength=101)
    assert silent_out.exists() and silent_out.stat().st_size > 0
    assert has_audio_stream(silent_out) is False
