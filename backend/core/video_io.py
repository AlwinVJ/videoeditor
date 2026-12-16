import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import time
from typing import Any, Dict, Optional
import cv2
import numpy as np

# Clamp OpenCV internal thread pool to 1 thread to avoid host oversubscription on cloud containers
cv2.setNumThreads(1)

from core.audio import create_ffmpeg_pipe_process, get_ffmpeg_executable, merge_audio
from core.worker import VideoFrameSegmenter
from core.utils import safe_unlink


def _write_pipe_frame(pipe, frame) -> None:
    """Write a full contiguous frame buffer to an unbuffered pipe without partial-write loss."""
    view = memoryview(frame).cast("B")
    total = len(view)
    offset = 0
    while offset < total:
        written = pipe.write(view[offset:])
        if not written:
            raise BrokenPipeError("FFmpeg stdin pipe accepted 0 bytes")
        offset += written


def get_video_metadata(video_path: Path) -> dict:
    """Extract metadata from a video file quickly from stream headers."""
    cap = cv2.VideoCapture(str(video_path))
    if not cap.isOpened():
        raise ValueError(f"Could not open video file: {video_path}")

    fps = cap.get(cv2.CAP_PROP_FPS)
    fps = fps if fps > 0 else 24.0
    width = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH))
    height = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT))
    total_frames = int(cap.get(cv2.CAP_PROP_FRAME_COUNT))
    duration_seconds = (total_frames / fps) if fps > 0 else 0.0

    cap.release()

    return {
        "width": width,
        "height": height,
        "fps": round(fps, 2),
        "total_frames": total_frames,
        "duration": round(duration_seconds, 2),
    }


def find_ffprobe_executable() -> Optional[str]:
    """Locate ffprobe on PATH or alongside the resolved FFmpeg binary, if available."""
    system_ffprobe = shutil.which("ffprobe")
    if system_ffprobe:
        return system_ffprobe
    try:
        ffmpeg_exe = Path(get_ffmpeg_executable())
        sibling_name = "ffprobe.exe" if ffmpeg_exe.suffix.lower() == ".exe" else "ffprobe"
        sibling = ffmpeg_exe.with_name(sibling_name)
        if sibling.exists() and sibling.is_file():
            return str(sibling)
    except Exception:
        pass
    return None


def _inspect_mp4_faststart(video_path: Path) -> Optional[bool]:
    """
    Walk top-level ISO BMFF atoms in an MP4/MOV file without loading it into memory.
    Returns True when 'moov' appears before 'mdat', False if 'mdat' comes first,
    or None if container layout cannot be classified.
    """
    try:
        file_size = video_path.stat().st_size
        if file_size < 16:
            return None
        moov_pos: Optional[int] = None
        mdat_pos: Optional[int] = None
        offset = 0
        steps = 0
        with open(video_path, "rb") as fh:
            while offset + 8 <= file_size and steps < 64:
                fh.seek(offset)
                header = fh.read(8)
                if len(header) < 8:
                    break
                atom_size = int.from_bytes(header[:4], "big")
                atom_type = header[4:8]
                if atom_type == b"moov" and moov_pos is None:
                    moov_pos = offset
                elif atom_type == b"mdat" and mdat_pos is None:
                    mdat_pos = offset
                if moov_pos is not None and mdat_pos is not None:
                    return moov_pos < mdat_pos
                if atom_size == 1:
                    ext = fh.read(8)
                    if len(ext) < 8:
                        break
                    atom_size = int.from_bytes(ext, "big")
                elif atom_size == 0:
                    break
                if atom_size < 8:
                    break
                offset += atom_size
                steps += 1
        if moov_pos is not None and mdat_pos is not None:
            return moov_pos < mdat_pos
        return moov_pos is not None
    except OSError:
        return None


def probe_video_streams(video_path: Path) -> Dict[str, Any]:
    """
    Inspect stream codec/format metadata using ffprobe when available, falling back
    to FFmpeg header probing so checks succeed even without a standalone ffprobe binary.
    """
    src = Path(video_path)
    info: Dict[str, Any] = {
        "codec": None,
        "pix_fmt": None,
        "has_video": False,
        "has_audio": False,
        "duration": None,
    }
    ffprobe_exe = find_ffprobe_executable()
    if ffprobe_exe:
        try:
            proc = subprocess.run(
                [
                    ffprobe_exe,
                    "-v",
                    "error",
                    "-show_streams",
                    "-show_format",
                    "-of",
                    "json",
                    str(src),
                ],
                capture_output=True,
                text=True,
                timeout=20,
            )
            if proc.returncode == 0 and proc.stdout.strip():
                payload = json.loads(proc.stdout)
                for stream in payload.get("streams") or []:
                    if not isinstance(stream, dict):
                        continue
                    kind = stream.get("codec_type")
                    if kind == "video" and not info["has_video"]:
                        info["has_video"] = True
                        info["codec"] = stream.get("codec_name")
                        info["pix_fmt"] = stream.get("pix_fmt")
                    elif kind == "audio":
                        info["has_audio"] = True
                fmt = payload.get("format") or {}
                if fmt.get("duration") is not None:
                    try:
                        info["duration"] = float(fmt["duration"])
                    except (TypeError, ValueError):
                        pass
                return info
        except Exception:
            pass

    ffmpeg_exe = get_ffmpeg_executable()
    proc = subprocess.run(
        [ffmpeg_exe, "-hide_banner", "-i", str(src)],
        capture_output=True,
        text=True,
        timeout=20,
    )
    stderr_text = proc.stderr or ""
    vid_match = re.search(
        r"Stream\s+#\d+:\d+[^\n]*?:\s*Video:\s*([^\s,(]+)[^,\n]*(?:,\s*([a-zA-Z0-9_]+))?",
        stderr_text,
    )
    if vid_match:
        info["has_video"] = True
        info["codec"] = vid_match.group(1).lower()
        info["pix_fmt"] = vid_match.group(2).lower() if vid_match.group(2) else None
    if re.search(r"Audio:\s*[a-zA-Z0-9_]+", stderr_text):
        info["has_audio"] = True
    dur_match = re.search(r"Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)", stderr_text)
    if dur_match:
        hrs = int(dur_match.group(1))
        mins = int(dur_match.group(2))
        secs = float(dur_match.group(3))
        info["duration"] = hrs * 3600 + mins * 60 + secs
    return info


def validate_video_file(
    video_path: Path,
    *,
    check_decode: bool = True,
) -> Dict[str, Any]:
    """
    Validate a rendered or downloaded video file structurally before persistence or composition:
    - Exists, regular file, non-empty bytes
    - Readable video container with valid stream headers
    - Positive width/height/fps/duration and decodable initial video frame
    - Tracks MP4 moov-before-mdat faststart readiness
    """
    src = Path(video_path)
    if not src.exists() or not src.is_file():
        raise FileNotFoundError(f"Video file was not found: '{src.name}'.")
    file_size = int(src.stat().st_size)
    if file_size <= 0:
        raise ValueError(f"Video file '{src.name}' is empty (0 bytes).")

    stream_info = probe_video_streams(src)
    if not stream_info.get("has_video"):
        raise ValueError(f"Video file '{src.name}' does not contain a readable video stream.")

    cap = cv2.VideoCapture(str(src))
    if not cap.isOpened():
        raise ValueError(f"Video file '{src.name}' could not be opened by decoder.")
    try:
        fps = float(cap.get(cv2.CAP_PROP_FPS) or 0.0)
        width = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH) or 0)
        height = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT) or 0)
        total_frames = int(cap.get(cv2.CAP_PROP_FRAME_COUNT) or 0)

        if width < 2 or height < 2:
            raise ValueError(f"Video file '{src.name}' has invalid dimensions ({width}x{height}).")

        if check_decode:
            ret, frame = cap.read()
            if not ret or frame is None or frame.size == 0:
                raise ValueError(f"Video file '{src.name}' contains no decodable video frames.")

        effective_fps = fps if fps > 0 else 24.0
        header_duration = (total_frames / effective_fps) if total_frames > 0 else 0.0
        probed_duration = float(stream_info.get("duration") or 0.0)
        duration = header_duration if header_duration > 0 else probed_duration
        if duration <= 0:
            raise ValueError(f"Video file '{src.name}' reported zero or invalid duration.")
    finally:
        cap.release()

    has_faststart = (
        _inspect_mp4_faststart(src) if src.suffix.lower() in {".mp4", ".mov", ".m4v"} else None
    )

    return {
        "width": width,
        "height": height,
        "fps": round(effective_fps, 2),
        "total_frames": total_frames,
        "duration": round(duration, 2),
        "size_bytes": file_size,
        "codec": stream_info.get("codec"),
        "pix_fmt": stream_info.get("pix_fmt"),
        "has_audio": bool(stream_info.get("has_audio", False)),
        "has_faststart": has_faststart,
    }


def compute_target_resolution(width: int, height: int, max_dimension: int = 1920) -> tuple[int, int]:
    """
    Scale resolution down if it exceeds max_dimension, ensuring both dimensions are even.
    Preserves exact aspect ratio.
    """
    max_side = max(width, height)
    if max_side > max_dimension:
        scale = max_dimension / float(max_side)
        width = int(width * scale)
        height = int(height * scale)

    # Both dimensions must be even for standard video codecs (libx264/yuv420p)
    width = width if width % 2 == 0 else width - 1
    height = height if height % 2 == 0 else height - 1

    return max(width, 2), max(height, 2)


def process_video(
    input_path: Path,
    output_path: Path,
    effect="blur",
    bg_image=None,
    blur_strength=51,
    progress_callback=None,
    max_duration_seconds: float = 600.0,
    frame_stride: int = None,
):
    """
    Process video with single-pass direct FFmpeg pipe streaming, adaptive frame stride,
    zero-copy memoryview writes, and single-thread clamping to prevent CPU throttling.
    """
    input_path = Path(input_path)
    output_path = Path(output_path)
    output_path.parent.mkdir(parents=True, exist_ok=True)

    cap = cv2.VideoCapture(str(input_path))
    if not cap.isOpened():
        raise ValueError(f"Error opening video file: {input_path}")

    ffmpeg_proc = None
    segmenter = None

    try:
        fps = cap.get(cv2.CAP_PROP_FPS)
        fps = fps if fps > 0 else 24.0

        orig_w = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH))
        orig_h = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT))
        total_frames = int(cap.get(cv2.CAP_PROP_FRAME_COUNT))

        duration = (total_frames / fps) if fps > 0 else 0.0
        if duration > max_duration_seconds:
            raise ValueError(
                f"Video duration ({duration:.1f}s) exceeds the maximum allowed limit "
                f"of {max_duration_seconds:.0f} seconds."
            )

        # Scale down 4K or excessive resolutions to ensure low memory and CPU footprint
        target_w, target_h = compute_target_resolution(orig_w, orig_h, max_dimension=1920)
        needs_resize = (target_w != orig_w) or (target_h != orig_h)

        # Compute adaptive frame stride if not explicitly specified (targets 8-10 inferences/s)
        if frame_stride is None:
            frame_stride = max(1, int(round(fps / 10.0)))

        # Initialize segmenter with target resolution and frame stride
        segmenter = VideoFrameSegmenter(
            effect=effect,
            bg_image=bg_image,
            blur_strength=blur_strength,
            target_size=(target_w, target_h),
            frame_stride=frame_stride,
        )

        # Launch single-pass FFmpeg streaming pipe
        ffmpeg_proc = create_ffmpeg_pipe_process(
            original_video=input_path,
            final_output=output_path,
            width=target_w,
            height=target_h,
            fps=fps,
        )

        frame_count = 0
        update_interval = max(1, total_frames // 100) if total_frames > 0 else 5

        # Reusable preallocated frame buffers prevent multi-MB per-frame heap churn
        decode_buf = None
        resize_buf = (
            np.empty((target_h, target_w, 3), dtype=np.uint8) if needs_resize else None
        )
        out_buf = (
            np.empty((target_h, target_w, 3), dtype=np.uint8)
            if effect != "none"
            else None
        )

        # Stream processed frames directly into FFmpeg stdin with zero-copy memoryview
        while True:
            if decode_buf is None:
                ret, frame = cap.read()
                if not ret or frame is None:
                    break
                decode_buf = frame
            else:
                if not cap.grab():
                    break
                ret, frame = cap.retrieve(decode_buf)
                if not ret or frame is None:
                    break

            if needs_resize:
                cv2.resize(frame, (target_w, target_h), dst=resize_buf, interpolation=cv2.INTER_LINEAR)
                work_frame = resize_buf
            else:
                work_frame = frame

            processed_frame = segmenter.process_frame(work_frame, out=out_buf)

            try:
                # Zero-copy memoryview write avoids allocating large temporary Python byte buffers
                _write_pipe_frame(ffmpeg_proc.stdin, processed_frame)
            except (BrokenPipeError, IOError) as e:
                raise RuntimeError("FFmpeg pipe closed unexpectedly during frame encoding.") from e

            frame_count += 1

            if progress_callback and total_frames > 0:
                if frame_count % update_interval == 0 or frame_count == total_frames:
                    progress_callback(min(frame_count / total_frames, 1.0))

        # Close stdin to signal EOF to FFmpeg, then wait with bounded timeout
        if ffmpeg_proc and ffmpeg_proc.stdin:
            ffmpeg_proc.stdin.close()
            ffmpeg_proc.stdin = None

        try:
            _, stderr_bytes = ffmpeg_proc.communicate(timeout=120)
        except subprocess.TimeoutExpired as exc:
            ffmpeg_proc.kill()
            ffmpeg_proc.communicate()
            raise RuntimeError("FFmpeg encoding timed out while finalizing output video.") from exc

        if ffmpeg_proc.returncode != 0:
            stderr_text = (stderr_bytes or b"").decode("utf-8", errors="replace")
            raise RuntimeError(f"FFmpeg streaming encoding failed ({ffmpeg_proc.returncode}): {stderr_text[:300]}")

    finally:
        if cap is not None and cap.isOpened():
            cap.release()
        if segmenter is not None:
            segmenter.close()
        if ffmpeg_proc is not None and ffmpeg_proc.poll() is None:
            try:
                ffmpeg_proc.kill()
            except Exception:
                pass

    return output_path
