"""Reproducible performance benchmark and per-stage profiler for AIdeo video processing.

Run from the repository root or backend directory:
    python backend/benchmarks/benchmark_video_processing.py
    python backend/benchmarks/benchmark_video_processing.py --resolutions 360p 720p 1080p --effects blur white
"""

from __future__ import annotations

import argparse
import ctypes
import json
import os
import platform
import shutil
import subprocess
import sys
import tempfile
import time
import tracemalloc
from dataclasses import asdict, dataclass
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

import cv2
import numpy as np

# Ensure backend package imports work regardless of current working directory
BENCHMARK_DIR = Path(__file__).resolve().parent
BACKEND_DIR = BENCHMARK_DIR.parent
REPO_ROOT = BACKEND_DIR.parent
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from core.audio import create_ffmpeg_pipe_process, get_ffmpeg_executable, has_audio_stream  # noqa: E402
from core.video_io import compute_target_resolution, get_video_metadata, process_video  # noqa: E402
from core.worker import VideoFrameSegmenter, get_shared_segmenter  # noqa: E402


def _get_win_memory_counters():
    import ctypes.wintypes as wintypes

    class PROCESS_MEMORY_COUNTERS(ctypes.Structure):
        _fields_ = [
            ("cb", wintypes.DWORD),
            ("PageFaultCount", wintypes.DWORD),
            ("PeakWorkingSetSize", ctypes.c_size_t),
            ("WorkingSetSize", ctypes.c_size_t),
            ("QuotaPeakPagedPoolUsage", ctypes.c_size_t),
            ("QuotaPagedPoolUsage", ctypes.c_size_t),
            ("QuotaPeakNonPagedPoolUsage", ctypes.c_size_t),
            ("QuotaNonPagedPoolUsage", ctypes.c_size_t),
            ("PagefileUsage", ctypes.c_size_t),
            ("PeakPagefileUsage", ctypes.c_size_t),
        ]

    kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
    kernel32.GetCurrentProcess.restype = wintypes.HANDLE
    psapi = ctypes.WinDLL("psapi", use_last_error=True)
    psapi.GetProcessMemoryInfo.argtypes = [
        wintypes.HANDLE,
        ctypes.POINTER(PROCESS_MEMORY_COUNTERS),
        wintypes.DWORD,
    ]
    psapi.GetProcessMemoryInfo.restype = wintypes.BOOL

    counters = PROCESS_MEMORY_COUNTERS()
    counters.cb = ctypes.sizeof(counters)
    handle = kernel32.GetCurrentProcess()
    if psapi.GetProcessMemoryInfo(handle, ctypes.byref(counters), counters.cb):
        return counters
    return None


def get_peak_rss_mb() -> float:
    """Return process peak RSS (Working Set) in MiB cross-platform."""
    if platform.system() == "Windows":
        counters = _get_win_memory_counters()
        return counters.PeakWorkingSetSize / (1024 * 1024) if counters else 0.0

    import resource  # POSIX only

    rss = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss
    # Linux reports KiB; macOS reports bytes
    divisor = 1024 * 1024 if platform.system() == "Darwin" else 1024
    return rss / divisor


def get_current_rss_mb() -> float:
    """Return current process RSS (Working Set) in MiB cross-platform."""
    if platform.system() == "Windows":
        counters = _get_win_memory_counters()
        return counters.WorkingSetSize / (1024 * 1024) if counters else 0.0
    return get_peak_rss_mb()


@dataclass
class EndToEndBenchmarkResult:
    clip_name: str
    resolution: str
    fps: float
    duration_s: float
    frame_count: int
    effect: str
    blur_strength: int
    wall_time_s: float
    processing_fps: float
    realtime_factor: float
    python_cpu_s: float
    python_cpu_pct: float
    tracemalloc_peak_mb: float
    process_peak_rss_mb: float
    output_size_bytes: int
    audio_preserved: bool


@dataclass
class StageProfileResult:
    clip_name: str
    resolution: str
    frame_count: int
    effect: str
    total_wall_s: float
    decode_resize_s: float
    mediapipe_total_s: float
    effect_composite_s: float
    ffmpeg_pipe_write_s: float
    ffmpeg_finalize_s: float
    processing_fps: float


RESOLUTION_PRESETS: Dict[str, Tuple[int, int]] = {
    "360p": (640, 360),
    "720p": (1280, 720),
    "1080p": (1920, 1080),
}


def generate_synthetic_clip(
    output_path: Path,
    width: int,
    height: int,
    fps: int = 30,
    duration_s: float = 5.0,
) -> Path:
    """Create a realistic synthetic H.264 + AAC test video with moving foreground & textured background."""
    ffmpeg_path = get_ffmpeg_executable()
    total_frames = int(round(fps * duration_s))

    # Build a static textured background grid once
    yy, xx = np.mgrid[0:height, 0:width]
    bg = np.empty((height, width, 3), dtype=np.uint8)
    bg[..., 0] = ((xx * 255) // max(1, width) + 20 * np.sin(yy / 24.0)).clip(0, 255).astype(np.uint8)
    bg[..., 1] = ((yy * 255) // max(1, height) + 20 * np.cos(xx / 24.0)).clip(0, 255).astype(np.uint8)
    bg[..., 2] = (120 + 40 * np.sin((xx + yy) / 40.0)).clip(0, 255).astype(np.uint8)
    # Add geometric bookshelf/room-like texture blocks
    for i in range(0, width, max(40, width // 10)):
        cv2.line(bg, (i, 0), (i, height), (70, 90, 110), 2)
    for j in range(0, height, max(40, height // 6)):
        cv2.line(bg, (0, j), (width, j), (85, 75, 95), 2)

    silent_video = output_path.with_name(output_path.stem + "_silent.mp4")
    cmd_video = [
        ffmpeg_path,
        "-y",
        "-loglevel",
        "error",
        "-f",
        "rawvideo",
        "-vcodec",
        "rawvideo",
        "-s",
        f"{width}x{height}",
        "-pix_fmt",
        "bgr24",
        "-r",
        str(fps),
        "-i",
        "pipe:0",
        "-c:v",
        "libx264",
        "-preset",
        "ultrafast",
        "-crf",
        "23",
        "-pix_fmt",
        "yuv420p",
        str(silent_video),
    ]
    proc = subprocess.Popen(cmd_video, stdin=subprocess.PIPE, stderr=subprocess.PIPE)
    assert proc.stdin is not None

    frame = np.empty_like(bg)
    head_r = max(24, height // 10)
    shoulder_rx = max(48, width // 10)
    shoulder_ry = max(60, height // 4)

    for idx in range(total_frames):
        np.copyto(frame, bg)
        cx = int(width * 0.5 + width * 0.12 * np.sin(2.0 * np.pi * idx / max(1, fps * 2)))
        cy_head = int(height * 0.38)
        cy_torso = int(height * 0.78)
        # Synthetic person silhouette (torso + head + subtle facial landmarks)
        cv2.ellipse(frame, (cx, cy_torso), (shoulder_rx, shoulder_ry), 0, 0, 360, (145, 75, 45), -1)
        cv2.circle(frame, (cx, cy_head), head_r, (140, 175, 220), -1)
        cv2.circle(frame, (cx - head_r // 3, cy_head - head_r // 8), max(3, head_r // 10), (40, 35, 35), -1)
        cv2.circle(frame, (cx + head_r // 3, cy_head - head_r // 8), max(3, head_r // 10), (40, 35, 35), -1)
        proc.stdin.write(memoryview(frame))

    _, stderr_bytes = proc.communicate()
    if proc.returncode != 0:
        raise RuntimeError(f"Failed generating synthetic video: {stderr_bytes.decode(errors='ignore')}")

    # Mux synthetic AAC audio track so audio handling is exercised too
    cmd_mux = [
        ffmpeg_path,
        "-y",
        "-loglevel",
        "error",
        "-i",
        str(silent_video),
        "-f",
        "lavfi",
        "-t",
        f"{duration_s:.3f}",
        "-i",
        "sine=frequency=440:sample_rate=44100",
        "-c:v",
        "copy",
        "-c:a",
        "aac",
        "-b:a",
        "128k",
        "-shortest",
        str(output_path),
    ]
    subprocess.run(cmd_mux, check=True, capture_output=True)
    if silent_video.exists():
        silent_video.unlink()
    return output_path


def generate_synthetic_bg_image(width: int = 1280, height: int = 720) -> np.ndarray:
    """Create a synthetic BGR background image for 'replace' benchmarks."""
    yy, xx = np.mgrid[0:height, 0:width]
    img = np.empty((height, width, 3), dtype=np.uint8)
    img[..., 0] = (180 - (yy * 100) // max(1, height)).clip(0, 255).astype(np.uint8)
    img[..., 1] = (90 + (xx * 80) // max(1, width)).clip(0, 255).astype(np.uint8)
    img[..., 2] = 60
    return img


def run_end_to_end_benchmark(
    clip_path: Path,
    clip_name: str,
    effect: str,
    blur_strength: int,
    bg_image: Optional[np.ndarray],
    out_dir: Path,
) -> EndToEndBenchmarkResult:
    """Benchmark full process_video() execution end-to-end."""
    meta = get_video_metadata(clip_path)
    out_path = out_dir / f"{clip_name}_{effect}_{blur_strength}.mp4"
    input_has_audio = has_audio_stream(clip_path)

    tracemalloc.start()
    cpu_start = time.process_time()
    wall_start = time.perf_counter()

    process_video(
        input_path=clip_path,
        output_path=out_path,
        effect=effect,
        bg_image=bg_image,
        blur_strength=blur_strength,
    )

    wall_time = max(1e-6, time.perf_counter() - wall_start)
    cpu_time = max(0.0, time.process_time() - cpu_start)
    _, py_peak = tracemalloc.get_traced_memory()
    tracemalloc.stop()

    peak_rss_mb = get_peak_rss_mb()
    output_size = out_path.stat().st_size if out_path.exists() else 0
    output_has_audio = has_audio_stream(out_path) if out_path.exists() else False

    frame_count = int(meta["total_frames"])
    duration_s = float(meta["duration"])
    processing_fps = frame_count / wall_time if frame_count > 0 else 0.0
    realtime_factor = wall_time / duration_s if duration_s > 0 else 0.0
    cpu_pct = (cpu_time / wall_time) * 100.0

    # Clean up output immediately to keep temp footprint tiny
    if out_path.exists():
        out_path.unlink()

    return EndToEndBenchmarkResult(
        clip_name=clip_name,
        resolution=f"{meta['width']}x{meta['height']}",
        fps=float(meta["fps"]),
        duration_s=round(duration_s, 3),
        frame_count=frame_count,
        effect=effect,
        blur_strength=blur_strength,
        wall_time_s=round(wall_time, 4),
        processing_fps=round(processing_fps, 2),
        realtime_factor=round(realtime_factor, 3),
        python_cpu_s=round(cpu_time, 4),
        python_cpu_pct=round(cpu_pct, 1),
        tracemalloc_peak_mb=round(py_peak / (1024 * 1024), 2),
        process_peak_rss_mb=round(peak_rss_mb, 2),
        output_size_bytes=output_size,
        audio_preserved=(not input_has_audio) or output_has_audio,
    )


def profile_stages(
    clip_path: Path,
    clip_name: str,
    effect: str,
    blur_strength: int,
    bg_image: Optional[np.ndarray],
    out_dir: Path,
) -> StageProfileResult:
    """Measure exact wall time spent in each pipeline stage."""
    meta = get_video_metadata(clip_path)
    orig_w, orig_h = int(meta["width"]), int(meta["height"])
    fps = float(meta["fps"]) or 30.0
    target_w, target_h = compute_target_resolution(orig_w, orig_h, max_dimension=1920)
    needs_resize = (target_w != orig_w) or (target_h != orig_h)
    frame_stride = max(1, int(round(fps / 10.0)))

    cap = cv2.VideoCapture(str(clip_path))
    out_path = out_dir / f"profile_{clip_name}_{effect}.mp4"
    segmenter = VideoFrameSegmenter(
        effect=effect,
        bg_image=bg_image,
        blur_strength=blur_strength,
        frame_stride=frame_stride,
    )
    ffmpeg_proc = create_ffmpeg_pipe_process(
        width=target_w,
        height=target_h,
        fps=fps,
        original_video=clip_path,
        final_output=out_path,
    )
    assert ffmpeg_proc.stdin is not None

    t_decode = 0.0
    t_mediapipe = 0.0
    t_effect = 0.0
    t_pipe = 0.0
    frames = 0
    total_start = time.perf_counter()

    # Use segmenter directly when customized path isn't easily splittable, OR split
    # only if segmenter exposes standard attributes cleanly; time full process_frame vs split.
    has_raw_segmenter = hasattr(segmenter, "segmenter") and hasattr(segmenter, "frame_stride")

    try:
        while True:
            s0 = time.perf_counter()
            ret, frame = cap.read()
            if not ret or frame is None:
                t_decode += time.perf_counter() - s0
                break
            if needs_resize:
                frame = cv2.resize(frame, (target_w, target_h), interpolation=cv2.INTER_LINEAR)
            s1 = time.perf_counter()
            t_decode += s1 - s0

            if has_raw_segmenter and effect != "none" and not hasattr(segmenter, "_compute_mask"):
                # Legacy VideoFrameSegmenter detailed instrumentation without modifying production code
                h, w = frame.shape[:2]
                if segmenter.effect == "replace" and segmenter.bg_image is not None:
                    if segmenter.bg_image.shape[:2] != (h, w):
                        segmenter.bg_image = cv2.resize(
                            segmenter.bg_image, (w, h), interpolation=cv2.INTER_LINEAR
                        )
                needs_inf = (
                    segmenter.cached_mask is None
                    or (segmenter.frame_idx % segmenter.frame_stride == 0)
                )
                if needs_inf:
                    import mediapipe as mp

                    small = cv2.resize(frame, (256, 256), interpolation=cv2.INTER_LINEAR)
                    rgb = cv2.cvtColor(small, cv2.COLOR_BGR2RGB)
                    mp_img = mp.Image(image_format=mp.ImageFormat.SRGB, data=rgb)
                    res = segmenter.segmenter.segment(mp_img)
                    raw_mask = res.category_mask.numpy_view()
                    segmenter.cached_mask = cv2.resize(
                        raw_mask, (w, h), interpolation=cv2.INTER_NEAREST
                    )
                segmenter.frame_idx += 1
                s2 = time.perf_counter()
                t_mediapipe += s2 - s1

                condition = (segmenter.cached_mask < 0.5)[..., None]
                if segmenter.effect == "blur":
                    bw = max(16, w // 4)
                    bh = max(16, h // 4)
                    sb = cv2.resize(frame, (bw, bh), interpolation=cv2.INTER_LINEAR)
                    bs = cv2.GaussianBlur(sb, (segmenter.blur_strength, segmenter.blur_strength), 0)
                    bl = cv2.resize(bs, (w, h), interpolation=cv2.INTER_LINEAR)
                    processed = np.where(condition, frame, bl)
                elif segmenter.effect == "replace" and segmenter.bg_image is not None:
                    processed = np.where(condition, frame, segmenter.bg_image)
                elif segmenter.effect == "white":
                    processed = np.where(condition, frame, 255)
                else:
                    processed = frame
                s3 = time.perf_counter()
                t_effect += s3 - s2
            else:
                processed = segmenter.process_frame(frame)
                s3 = time.perf_counter()
                # When optimized segmenter stores last timings, collect them if available
                if hasattr(segmenter, "last_stage_timings"):
                    t_mediapipe += segmenter.last_stage_timings.get("mediapipe", 0.0)
                    t_effect += segmenter.last_stage_timings.get("effect", 0.0)
                else:
                    t_effect += s3 - s1

            s4 = time.perf_counter()
            ffmpeg_proc.stdin.write(memoryview(processed))
            s5 = time.perf_counter()
            t_pipe += s5 - s4
            frames += 1

        s_fin0 = time.perf_counter()
        ffmpeg_proc.communicate()
        t_finalize = time.perf_counter() - s_fin0
    finally:
        cap.release()
        segmenter.close()
        if out_path.exists():
            out_path.unlink()

    total_wall = max(1e-6, time.perf_counter() - total_start)
    return StageProfileResult(
        clip_name=clip_name,
        resolution=f"{target_w}x{target_h}",
        frame_count=frames,
        effect=effect,
        total_wall_s=round(total_wall, 4),
        decode_resize_s=round(t_decode, 4),
        mediapipe_total_s=round(t_mediapipe, 4),
        effect_composite_s=round(t_effect, 4),
        ffmpeg_pipe_write_s=round(t_pipe, 4),
        ffmpeg_finalize_s=round(t_finalize, 4),
        processing_fps=round(frames / total_wall, 2) if frames else 0.0,
    )


def print_report(
    e2e_results: List[EndToEndBenchmarkResult],
    stage_results: List[StageProfileResult],
    warmup_s: float,
) -> None:
    print("\n" + "=" * 96)
    print(f"AIdeo Video Processing Benchmark  (Segmenter Warmup: {warmup_s:.3f}s)")
    print("=" * 96)
    header = (
        f"{'Clip':<11} {'Res':<10} {'Eff':<7} {'Blur':>4} {'Time(s)':>8} "
        f"{'FPS':>7} {'RTF':>6} {'CPU%':>6} {'PyPkMB':>7} {'RSS_MB':>7} {'Audio':>5}"
    )
    print(header)
    print("-" * 96)
    for r in e2e_results:
        print(
            f"{r.clip_name:<11} {r.resolution:<10} {r.effect:<7} {r.blur_strength:>4} "
            f"{r.wall_time_s:>8.3f} {r.processing_fps:>7.2f} {r.realtime_factor:>6.2f} "
            f"{r.python_cpu_pct:>6.1f} {r.tracemalloc_peak_mb:>7.2f} "
            f"{r.process_peak_rss_mb:>7.1f} {'OK' if r.audio_preserved else 'NO':>5}"
        )

    print("\n" + "-" * 96)
    print("Per-Stage Breakdown")
    print("-" * 96)
    sheader = (
        f"{'Clip':<11} {'Res':<10} {'Eff':<7} {'Total(s)':>8} "
        f"{'Decode%':>8} {'MP_Seg%':>8} {'Effect%':>8} {'PipeWr%':>8} {'FFFin%':>8}"
    )
    print(sheader)
    print("-" * 96)
    for s in stage_results:
        t = max(1e-6, s.total_wall_s)
        print(
            f"{s.clip_name:<11} {s.resolution:<10} {s.effect:<7} {s.total_wall_s:>8.3f} "
            f"{100 * s.decode_resize_s / t:>7.1f}% "
            f"{100 * s.mediapipe_total_s / t:>7.1f}% "
            f"{100 * s.effect_composite_s / t:>7.1f}% "
            f"{100 * s.ffmpeg_pipe_write_s / t:>7.1f}% "
            f"{100 * s.ffmpeg_finalize_s / t:>7.1f}%"
        )
    print("=" * 96 + "\n")


def main() -> int:
    parser = argparse.ArgumentParser(description="Benchmark and profile AIdeo video processing.")
    parser.add_argument(
        "--resolutions",
        nargs="+",
        default=["360p", "720p", "1080p"],
        choices=list(RESOLUTION_PRESETS.keys()),
    )
    parser.add_argument(
        "--effects",
        nargs="+",
        default=["blur", "white", "replace"],
        choices=["blur", "white", "replace", "none"],
    )
    parser.add_argument("--duration", type=float, default=5.0)
    parser.add_argument("--blur-strength", type=int, default=51)
    parser.add_argument("--json-out", type=Path, default=None)
    parser.add_argument("--include-sample", action="store_true", default=True)
    args = parser.parse_args()

    # Warm up shared MediaPipe segmenter once (mirrors running FastAPI worker)
    t0 = time.perf_counter()
    get_shared_segmenter()
    warmup_s = time.perf_counter() - t0

    temp_root = Path(tempfile.mkdtemp(prefix="aideo_bench_"))
    try:
        clips: List[Tuple[str, Path]] = []
        sample_mp4 = REPO_ROOT / "sample.mp4"
        if args.include_sample and sample_mp4.exists():
            clips.append(("sample", sample_mp4))

        for res_key in args.resolutions:
            w, h = RESOLUTION_PRESETS[res_key]
            clip_file = temp_root / f"synth_{res_key}.mp4"
            generate_synthetic_clip(clip_file, w, h, fps=30, duration_s=args.duration)
            clips.append((res_key, clip_file))

        bg_img = generate_synthetic_bg_image(1280, 720)
        e2e_results: List[EndToEndBenchmarkResult] = []
        stage_results: List[StageProfileResult] = []

        for clip_name, clip_path in clips:
            for effect in args.effects:
                e2e_results.append(
                    run_end_to_end_benchmark(
                        clip_path=clip_path,
                        clip_name=clip_name,
                        effect=effect,
                        blur_strength=args.blur_strength,
                        bg_image=bg_img.copy() if effect == "replace" else None,
                        out_dir=temp_root,
                    )
                )
                stage_results.append(
                    profile_stages(
                        clip_path=clip_path,
                        clip_name=clip_name,
                        effect=effect,
                        blur_strength=args.blur_strength,
                        bg_image=bg_img.copy() if effect == "replace" else None,
                        out_dir=temp_root,
                    )
                )

        print_report(e2e_results, stage_results, warmup_s)

        if args.json_out:
            args.json_out.parent.mkdir(parents=True, exist_ok=True)
            payload: Dict[str, Any] = {
                "warmup_s": round(warmup_s, 4),
                "cpu_count": os.cpu_count(),
                "end_to_end": [asdict(r) for r in e2e_results],
                "stage_profiles": [asdict(s) for s in stage_results],
            }
            args.json_out.write_text(json.dumps(payload, indent=2), encoding="utf-8")
            print(f"Saved JSON report to {args.json_out}")
    finally:
        shutil.rmtree(temp_root, ignore_errors=True)

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
