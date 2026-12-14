import os
import re
import shutil
import subprocess
from pathlib import Path
from typing import Tuple


def get_ffmpeg_executable() -> str:
    """
    Resolve a working FFmpeg binary path.
    Prefers system FFmpeg on PATH (e.g., Render Docker / OS package) and falls
    back to the bundled imageio-ffmpeg executable for local development.
    """
    system_ffmpeg = shutil.which("ffmpeg")
    if system_ffmpeg:
        return system_ffmpeg
    try:
        import imageio_ffmpeg as ffmpeg

        bundled_ffmpeg = ffmpeg.get_ffmpeg_exe()
        if bundled_ffmpeg and os.path.exists(bundled_ffmpeg):
            return bundled_ffmpeg
    except Exception as exc:
        raise RuntimeError(
            "FFmpeg executable is unavailable. Install FFmpeg on system PATH or ensure imageio-ffmpeg is installed."
        ) from exc
    raise RuntimeError(
        "FFmpeg executable is unavailable. Install FFmpeg on system PATH or ensure imageio-ffmpeg is installed."
    )


def probe_audio_stream(video_path: Path) -> Tuple[bool, bool]:
    """
    Probe a video file once via FFmpeg stderr.
    Returns (has_audio, is_aac_codec).
    """
    ffmpeg_path = get_ffmpeg_executable()
    try:
        proc = subprocess.run(
            [ffmpeg_path, "-hide_banner", "-i", str(video_path)],
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
            timeout=15,
        )
        match = re.search(r"Audio:\s*([a-zA-Z0-9_]+)", proc.stderr or "")
        if not match:
            return False, False
        return True, match.group(1).lower() == "aac"
    except Exception as e:
        print(f"Audio stream probe failed for {video_path}: {e}")
        return False, False


def create_ffmpeg_pipe_process(
    original_video: Path,
    final_output: Path,
    width: int,
    height: int,
    fps: float,
):
    """
    Launch an FFmpeg process that accepts raw BGR frames from stdin and multiplexes
    audio directly from the original video in a single pass.
    Stream-copies compatible AAC audio without re-encoding, omits audio demuxing for
    silent sources, and sizes the stdin buffer to match raw frame writes.
    """
    ffmpeg_path = get_ffmpeg_executable()
    final_output = Path(final_output)
    final_output.parent.mkdir(parents=True, exist_ok=True)

    has_audio, is_aac = probe_audio_stream(Path(original_video))

    command = [
        ffmpeg_path,
        "-y",
        "-loglevel", "error",
        "-f", "rawvideo",
        "-vcodec", "rawvideo",
        "-s", f"{width}x{height}",
        "-pix_fmt", "bgr24",
        "-r", str(fps),
        "-i", "pipe:0",
    ]
    if has_audio:
        command.extend(["-i", str(original_video)])

    command.extend([
        "-c:v", "libx264",
        "-preset", "ultrafast",
        "-tune", "fastdecode",
        "-crf", "23",
        "-threads", "2",
        "-map", "0:v:0",
        "-pix_fmt", "yuv420p",
        "-movflags", "+faststart",
    ])

    if has_audio:
        command.extend(["-map", "1:a:0?"])
        if is_aac:
            command.extend(["-c:a", "copy"])
        else:
            command.extend(["-c:a", "aac", "-b:a", "192k"])

    command.append(str(final_output))

    return subprocess.Popen(
        command,
        stdin=subprocess.PIPE,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.PIPE,
        # Unbuffered FileIO passes the contiguous memoryview directly without 6MB BufferedWriter copies
        bufsize=0,
    )


def merge_audio(original_video, processed_video, final_output, timeout=180):
    """
    Fallback helper to multiplex original audio onto a processed video file.
    """
    ffmpeg_path = get_ffmpeg_executable()
    final_output = Path(final_output)
    final_output.parent.mkdir(parents=True, exist_ok=True)

    command = [
        ffmpeg_path,
        "-y",
        "-loglevel", "error",
        "-i", str(processed_video),
        "-i", str(original_video),
        "-c:v", "libx264",
        "-preset", "ultrafast",
        "-tune", "fastdecode",
        "-crf", "23",
        "-threads", "2",
        "-c:a", "aac",
        "-b:a", "192k",
        "-map", "0:v:0",
        "-map", "1:a:0?",
        "-pix_fmt", "yuv420p",
        "-movflags", "+faststart",
        str(final_output),
    ]

    try:
        subprocess.run(
            command,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
            timeout=timeout,
            check=True,
        )
        return final_output
    except subprocess.TimeoutExpired as e:
        print(f"FFmpeg process timed out after {timeout} seconds.")
        raise TimeoutError(f"Video encoding timed out after {timeout} seconds.") from e
    except subprocess.CalledProcessError as e:
        stderr_output = e.stderr if e.stderr else "Unknown FFmpeg error"
        print(f"FFmpeg failed with exit code {e.returncode}: {stderr_output}")
        raise RuntimeError(f"FFmpeg encoding failed: {stderr_output[:300]}") from e


def has_audio_stream(video_path: Path) -> bool:
    """
    Check if a video file has at least one audio stream using an FFmpeg probe.
    Returns True if an audio stream is detected, False otherwise.
    """
    has_audio, _ = probe_audio_stream(video_path)
    return has_audio


def extract_audio_for_transcription(
    video_path: Path,
    output_audio_path: Path,
    timeout: int = 120,
) -> Path:
    """
    Extract speech-optimized mono MP3 audio (16kHz, 64kbps) from a video file.
    Whisper natively operates on 16kHz audio; mono 16kHz 64k maximizes compression
    to comfortably remain well below Groq's 25 MB upload limit without degrading speech clarity.
    """
    video_path = Path(video_path)
    output_audio_path = Path(output_audio_path)
    output_audio_path.parent.mkdir(parents=True, exist_ok=True)

    if not video_path.exists():
        raise FileNotFoundError(f"Video file not found: {video_path}")

    if not has_audio_stream(video_path):
        raise ValueError("The selected video does not contain an audio track to transcribe.")

    ffmpeg_path = get_ffmpeg_executable()
    command = [
        ffmpeg_path,
        "-y",
        "-loglevel", "error",
        "-i", str(video_path),
        "-vn",                   # Omit video stream
        "-acodec", "libmp3lame", # MP3 audio encoding
        "-ar", "16000",          # 16kHz sampling rate
        "-ac", "1",              # Mono channel
        "-b:a", "64k",           # 64kbps bitrate
        str(output_audio_path),
    ]

    try:
        subprocess.run(
            command,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
            timeout=timeout,
            check=True,
        )
    except subprocess.TimeoutExpired as e:
        raise TimeoutError(f"Audio extraction timed out after {timeout} seconds.") from e
    except subprocess.CalledProcessError as e:
        stderr_output = e.stderr.strip() if e.stderr else "Unknown FFmpeg error"
        raise RuntimeError(f"Audio extraction failed: {stderr_output[:300]}") from e

    if not output_audio_path.exists() or output_audio_path.stat().st_size == 0:
        raise RuntimeError("Extracted audio file is empty or was not created.")

    return output_audio_path

