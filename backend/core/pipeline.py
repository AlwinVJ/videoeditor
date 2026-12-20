import copy
import hashlib
import json
import logging
from pathlib import Path
import re
import socket
import subprocess
import textwrap
import time
from typing import Any, Callable, Dict, List, Optional, Tuple
import urllib.error
import urllib.parse
import urllib.request

import cv2
from PIL import Image, ImageColor, ImageDraw, ImageFont, ImageOps

from core.audio import get_ffmpeg_executable, has_audio_stream
from core.utils import generate_safe_filename, safe_unlink
from core.video_io import compute_target_resolution, get_video_metadata, validate_video_file

logger = logging.getLogger("aideo.pipeline")

DEFAULT_DOWNLOAD_TIMEOUT = 45
MAX_PREFERRED_STOCK_BYTES = 55 * 1024 * 1024


def _stream_download_url(
    remote_url_str: str,
    cached_path: Path,
    label: str,
    timeout: int = DEFAULT_DOWNLOAD_TIMEOUT,
    min_cached_bytes: int = 1024,
    max_attempts: int = 3,
    retry_backoff_seconds: float = 0.6,
    max_bytes: Optional[int] = None,
) -> Path:
    """Resolve local file/URI or stream-download HTTP(S) asset to cached_path atomically with retries."""
    if cached_path.exists() and cached_path.stat().st_size > min_cached_bytes:
        return cached_path

    if remote_url_str.startswith("file://"):
        local_cand = Path(urllib.parse.unquote(urllib.parse.urlparse(remote_url_str).path))
        if local_cand.exists() and local_cand.stat().st_size > 0:
            return local_cand
        raise FileNotFoundError(f"Local file URI target not found: {remote_url_str}")

    local_p = Path(remote_url_str)
    if local_p.exists() and local_p.is_file() and local_p.stat().st_size > 0:
        return local_p

    cached_path.parent.mkdir(parents=True, exist_ok=True)
    tmp_download_path = cached_path.with_suffix(cached_path.suffix + ".part.tmp")
    headers = {
        "User-Agent": (
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
            "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36"
        )
    }
    if "pixabay.com" in remote_url_str:
        headers["Referer"] = "https://pixabay.com/"

    attempts = max(1, int(max_attempts))
    last_exc: Optional[Exception] = None

    for attempt in range(1, attempts + 1):
        req = urllib.request.Request(remote_url_str, headers=headers)
        try:
            with urllib.request.urlopen(req, timeout=timeout) as response:
                content_type = str(response.headers.get("Content-Type", "") or "").lower()
                if content_type.startswith("text/html") or "application/json" in content_type:
                    raise RuntimeError(
                        f"Unexpected non-media content-type ({content_type}) while downloading {label}."
                    )
                expected_len_raw = response.headers.get("Content-Length")
                expected_len = (
                    int(expected_len_raw)
                    if expected_len_raw and str(expected_len_raw).strip().isdigit()
                    else None
                )
                if max_bytes is not None and expected_len is not None and expected_len > max_bytes:
                    raise ValueError(
                        f"Remote asset {label} exceeds preferred size limit ({expected_len} > {max_bytes} bytes)."
                    )
                bytes_written = 0
                with open(tmp_download_path, "wb") as out_fh:
                    while True:
                        chunk = response.read(65536)
                        if not chunk:
                            break
                        bytes_written += len(chunk)
                        if max_bytes is not None and bytes_written > max_bytes:
                            raise ValueError(
                                f"Streamed asset {label} exceeded size limit ({max_bytes} bytes)."
                            )
                        out_fh.write(chunk)

            if not tmp_download_path.exists() or bytes_written == 0:
                safe_unlink(tmp_download_path)
                raise RuntimeError(f"Downloaded {label} is empty.")

            if expected_len is not None and expected_len > 0 and bytes_written != expected_len:
                safe_unlink(tmp_download_path)
                raise RuntimeError(
                    f"Incomplete download for {label}: received {bytes_written} of {expected_len} bytes."
                )

            if cached_path.exists():
                safe_unlink(cached_path)
            tmp_download_path.rename(cached_path)
            return cached_path
        except urllib.error.HTTPError as e:
            safe_unlink(tmp_download_path)
            is_retryable = e.code in {429, 500, 502, 503, 504}
            last_exc = RuntimeError(f"Failed to download {label} (HTTP {e.code}): {e.reason}")
            if is_retryable and attempt < attempts:
                time.sleep(retry_backoff_seconds * (2 ** (attempt - 1)))
                continue
            raise last_exc from e
        except urllib.error.URLError as e:
            safe_unlink(tmp_download_path)
            if isinstance(e.reason, socket.timeout):
                last_exc = TimeoutError(f"Download timed out for {label}. Please try again.")
            else:
                last_exc = ConnectionError(
                    f"Could not connect to download {label}. Please verify your internet connection."
                )
            if attempt < attempts:
                time.sleep(retry_backoff_seconds * (2 ** (attempt - 1)))
                continue
            raise last_exc from e
        except (socket.timeout, TimeoutError) as e:
            safe_unlink(tmp_download_path)
            last_exc = TimeoutError(f"Download timed out for {label}. Please try again.")
            if attempt < attempts:
                time.sleep(retry_backoff_seconds * (2 ** (attempt - 1)))
                continue
            raise last_exc from e
        except Exception as e:
            safe_unlink(tmp_download_path)
            last_exc = RuntimeError(f"Unexpected error while downloading {label}: {str(e)}")
            if attempt < attempts and "Incomplete download" in str(e):
                time.sleep(retry_backoff_seconds * (2 ** (attempt - 1)))
                continue
            raise last_exc from e

    assert last_exc is not None
    raise last_exc


def _download_with_fallbacks(
    candidate_urls: List[Optional[str]],
    cached_path: Path,
    label: str,
    timeout: int = DEFAULT_DOWNLOAD_TIMEOUT,
    min_cached_bytes: int = 1024,
    validator: Optional[Callable[[Path], None]] = None,
) -> Path:
    """Attempt downloading candidate URLs in priority order, validating each candidate."""
    urls: List[str] = []
    seen = set()
    for raw in candidate_urls:
        if raw and str(raw).strip():
            cleaned = str(raw).strip()
            if cleaned not in seen:
                seen.add(cleaned)
                urls.append(cleaned)

    last_exc: Optional[Exception] = None
    for idx, url in enumerate(urls):
        has_fallback = idx < len(urls) - 1
        try:
            download_kwargs: Dict[str, Any] = {
                "label": label,
                "timeout": timeout,
                "min_cached_bytes": min_cached_bytes,
            }
            if has_fallback:
                download_kwargs["max_bytes"] = MAX_PREFERRED_STOCK_BYTES
            downloaded = _stream_download_url(
                url,
                cached_path,
                **download_kwargs,
            )
            if validator is not None:
                try:
                    validator(downloaded)
                except Exception:
                    if downloaded == cached_path:
                        safe_unlink(cached_path)
                    raise
            return downloaded
        except Exception as exc:
            last_exc = exc
            logger.warning("Candidate download failed for %s (%s): %s", label, url[:80], exc)
            continue

    assert last_exc is not None
    raise last_exc


def validate_stock_video_asset(video_path: Path) -> Dict[str, Any]:
    """Validate that a local/downloaded B-roll stock clip is a decodable non-empty video."""
    return validate_video_file(video_path, check_decode=True)


def download_stock_clip(
    clip: Dict[str, Any],
    temp_dir: Path,
    timeout: int = DEFAULT_DOWNLOAD_TIMEOUT,
) -> Path:
    """
    Acquire and structurally validate a stock clip video file on disk (local_path, cache, or remote URL).
    """
    if not isinstance(clip, dict):
        raise ValueError("Invalid stock clip: expected a dictionary.")

    clip_id = clip.get("id") or "clip"

    for path_key in ("local_path", "path", "file_path"):
        cand = clip.get(path_key)
        if cand:
            p = Path(cand)
            if p.exists() and p.is_file() and p.stat().st_size > 0:
                validate_stock_video_asset(p)
                return p

    candidates = [
        clip.get("download_url"),
        clip.get("source_url"),
        clip.get("preview_url"),
    ]
    if not any(c and str(c).strip() for c in candidates):
        raise ValueError(
            f"Stock clip #{clip_id} does not contain a valid download or preview URL."
        )

    temp_dir = Path(temp_dir)
    temp_dir.mkdir(parents=True, exist_ok=True)
    cached_path = temp_dir / f"stock_clip_{clip_id}.mp4"
    if cached_path.exists():
        try:
            validate_stock_video_asset(cached_path)
            return cached_path
        except Exception:
            safe_unlink(cached_path)

    return _download_with_fallbacks(
        candidates,
        cached_path,
        label=f"stock clip #{clip_id}",
        timeout=timeout,
        min_cached_bytes=1024,
        validator=validate_stock_video_asset,
    )


def get_image_metadata(image_path: Path | str) -> Dict[str, Any]:
    """Validate an image file and extract normalized dimensions and aspect ratio."""
    p = Path(image_path)
    if not p.exists() or not p.is_file() or p.stat().st_size == 0:
        raise FileNotFoundError(f"Image file not found or empty: {p}")
    try:
        with Image.open(p) as img:
            img.verify()
        with Image.open(p) as img:
            transposed = ImageOps.exif_transpose(img)
            w, h = transposed.size
            fmt = img.format or p.suffix.lstrip(".").upper()
    except Exception as exc:
        raise ValueError(f"Invalid or corrupted image file '{p.name}': {exc}") from exc

    if w <= 0 or h <= 0:
        raise ValueError(f"Image file '{p.name}' has invalid dimensions.")

    return {
        "width": int(w),
        "height": int(h),
        "aspect_ratio": f"{int(w)}:{int(h)}",
        "format": str(fmt or "IMAGE"),
    }


def download_stock_image(
    asset: Dict[str, Any] | str,
    temp_dir: Path,
    timeout: int = DEFAULT_DOWNLOAD_TIMEOUT,
) -> Path:
    """
    Download and validate a stock image into an EXIF-corrected RGB PNG in temp_dir
    so FFmpeg handles all aspect ratios, orientations, and source formats reliably.
    """
    if isinstance(asset, str):
        asset_dict: Dict[str, Any] = {"source_url": asset}
    elif isinstance(asset, dict):
        asset_dict = asset
    else:
        raise ValueError("Invalid stock image asset.")

    candidates = [
        asset_dict.get("download_url"),
        asset_dict.get("source_url"),
        asset_dict.get("preview_url"),
        asset_dict.get("image_url"),
        asset_dict.get("thumbnail_url"),
    ]
    first_url = next((str(c).strip() for c in candidates if c and str(c).strip()), None)
    asset_id = asset_dict.get("id") or asset_dict.get("source_asset_id")
    if not asset_id and first_url:
        asset_id = hashlib.sha1(first_url.encode("utf-8")).hexdigest()[:10]
    asset_id = re.sub(r"[^a-zA-Z0-9_-]", "_", str(asset_id or "img"))

    temp_dir = Path(temp_dir)
    temp_dir.mkdir(parents=True, exist_ok=True)
    normalized_png = temp_dir / f"stock_image_{asset_id}_norm.png"
    if normalized_png.exists() and normalized_png.stat().st_size > 0:
        return normalized_png

    local_source: Optional[Path] = None
    for path_key in ("local_path", "path", "file_path"):
        cand = asset_dict.get(path_key)
        if cand:
            p = Path(cand)
            if p.exists() and p.is_file() and p.stat().st_size > 0:
                local_source = p
                break

    if local_source is None:
        if not first_url:
            raise ValueError(f"Stock image #{asset_id} does not contain a valid image URL.")
        raw_path = temp_dir / f"stock_image_{asset_id}.raw"
        local_source = _download_with_fallbacks(
            candidates,
            raw_path,
            label=f"stock image #{asset_id}",
            timeout=timeout,
            min_cached_bytes=64,
        )

    # Validate & normalize to RGB PNG
    get_image_metadata(local_source)
    with Image.open(local_source) as img:
        rgb = ImageOps.exif_transpose(img).convert("RGB")
        rgb.save(normalized_png, format="PNG")
    return normalized_png


def _load_font(size: int, bold: bool = False) -> ImageFont.ImageFont | ImageFont.FreeTypeFont:
    candidates = (
        [
            "DejaVuSans-Bold.ttf",
            "LiberationSans-Bold.ttf",
            "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
            "/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf",
            "C:\\Windows\\Fonts\\arialbd.ttf",
            "C:\\Windows\\Fonts\\segoeuib.ttf",
        ]
        if bold
        else [
            "DejaVuSans.ttf",
            "LiberationSans-Regular.ttf",
            "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
            "/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf",
            "C:\\Windows\\Fonts\\arial.ttf",
            "C:\\Windows\\Fonts\\segoeui.ttf",
        ]
    )
    for font_path in candidates:
        try:
            return ImageFont.truetype(font_path, size=max(12, int(size)))
        except Exception:
            continue
    try:
        return ImageFont.load_default(size=max(12, int(size)))
    except TypeError:
        return ImageFont.load_default()


def render_title_card_image(
    *,
    title: str,
    subtitle: Optional[str],
    width: int,
    height: int,
    output_path: Path,
    background_image_path: Optional[Path] = None,
    fit_mode: str = "cover",
    background_color: str = "#14151F",
    attribution: Optional[str] = None,
) -> Path:
    """
    Render an Intro or Thank-You title card as a high-contrast PNG at exact output resolution.
    Uses either a selected stock background image (cover/contain without stretching)
    with a dark readability scrim, or a clean solid studio background.
    """
    out = Path(output_path)
    out.parent.mkdir(parents=True, exist_ok=True)
    try:
        bg_rgb = ImageColor.getrgb(background_color or "#14151F")
    except Exception:
        bg_rgb = (20, 21, 31)

    canvas = Image.new("RGB", (width, height), bg_rgb)

    if background_image_path and Path(background_image_path).exists():
        with Image.open(background_image_path) as bg:
            src_rgb = ImageOps.exif_transpose(bg).convert("RGB")
            if fit_mode == "contain":
                fitted = ImageOps.contain(src_rgb, (width, height), method=Image.Resampling.LANCZOS)
                paste_x = (width - fitted.width) // 2
                paste_y = (height - fitted.height) // 2
                canvas.paste(fitted, (paste_x, paste_y))
            else:
                canvas = ImageOps.fit(src_rgb, (width, height), method=Image.Resampling.LANCZOS)

        # Dark translucent overlay scrim for readable typography over photography
        scrim = Image.new("RGBA", (width, height), (10, 12, 22, 165))
        canvas = Image.alpha_composite(canvas.convert("RGBA"), scrim).convert("RGB")
    else:
        # Subtle top/bottom studio accent bars on solid card
        draw_bg = ImageDraw.Draw(canvas)
        bar_h = max(4, height // 90)
        draw_bg.rectangle([(0, 0), (width, bar_h)], fill=(109, 74, 255))
        draw_bg.rectangle([(0, height - bar_h), (width, height)], fill=(109, 74, 255))

    draw = ImageDraw.Draw(canvas)
    title_size = max(24, min(72, int(height * 0.072)))
    subtitle_size = max(16, min(42, int(height * 0.040)))
    title_font = _load_font(title_size, bold=True)
    subtitle_font = _load_font(subtitle_size, bold=False)

    max_chars_title = max(14, int((width * 0.78) / max(10, title_size * 0.56)))
    max_chars_sub = max(20, int((width * 0.80) / max(8, subtitle_size * 0.52)))

    title_lines = textwrap.wrap(str(title or "").strip(), width=max_chars_title)[:4] or ["AIdeo"]
    sub_lines = textwrap.wrap(str(subtitle or "").strip(), width=max_chars_sub)[:3] if subtitle else []

    line_gap = max(8, int(title_size * 0.25))
    title_block_h = len(title_lines) * (title_size + line_gap)
    sub_block_h = len(sub_lines) * (subtitle_size + max(6, int(subtitle_size * 0.25)))
    total_h = title_block_h + (sub_block_h + max(16, height // 36) if sub_lines else 0)

    cursor_y = max(24, (height - total_h) // 2)
    for line in title_lines:
        bbox = draw.textbbox((0, 0), line, font=title_font)
        tw = bbox[2] - bbox[0]
        draw.text(((width - tw) // 2, cursor_y), line, font=title_font, fill=(255, 255, 255))
        cursor_y += title_size + line_gap

    if sub_lines:
        cursor_y += max(12, height // 40)
        for line in sub_lines:
            bbox = draw.textbbox((0, 0), line, font=subtitle_font)
            sw = bbox[2] - bbox[0]
            draw.text(((width - sw) // 2, cursor_y), line, font=subtitle_font, fill=(214, 218, 235))
            cursor_y += subtitle_size + max(6, int(subtitle_size * 0.25))

    if attribution:
        attr_font = _load_font(max(12, int(height * 0.022)), bold=False)
        attr_text = str(attribution).strip()
        bbox = draw.textbbox((0, 0), attr_text, font=attr_font)
        aw = bbox[2] - bbox[0]
        ah = bbox[3] - bbox[1]
        draw.text(
            (max(16, width - aw - 20), max(12, height - ah - 18)),
            attr_text,
            font=attr_font,
            fill=(185, 190, 210),
        )

    canvas.save(out, format="PNG")
    return out


def resolve_placement_overlaps(
    placements: List[Dict[str, Any]],
    total_duration: Optional[float] = None,
) -> List[Dict[str, Any]]:
    """
    Ensure every placement has a visible, non-zero duration and does not get completely occluded.
    If multiple placements share identical start times or overlap completely, partition the span
    evenly among them so that EVERY clip is visible sequentially in the final video.
    """
    if not placements or len(placements) <= 1:
        return placements

    resolved = copy.deepcopy(placements)

    # Pre-clamp inputs within [0.0, total_duration] so overlap partitioning stays bounded
    if total_duration and total_duration > 0:
        for p in resolved:
            s = max(0.0, min(float(p.get("start", 0.0)), max(0.0, total_duration - 0.1)))
            e = max(round(s + 0.1, 2), min(float(p.get("end", 0.0)), total_duration))
            p["start"] = round(s, 2)
            p["end"] = round(min(e, total_duration), 2)

    resolved.sort(key=lambda x: (float(x.get("start", 0.0)), float(x.get("end", 0.0))))

    # Pass 1: Cluster placements with identical/near-identical start times (< 0.05s)
    i = 0
    n = len(resolved)
    while i < n:
        c_start = float(resolved[i].get("start", 0.0))
        c_end = float(resolved[i].get("end", 0.0))
        j = i + 1
        while j < n and abs(float(resolved[j].get("start", 0.0)) - c_start) < 0.05:
            c_end = max(c_end, float(resolved[j].get("end", 0.0)))
            j += 1

        cluster_size = j - i
        if cluster_size > 1:
            span_dur = max(0.1 * cluster_size, c_end - c_start)
            if total_duration and total_duration > 0:
                span_dur = min(span_dur, total_duration - c_start)
            step = span_dur / cluster_size
            for k_idx in range(cluster_size):
                s_k = round(c_start + (k_idx * step), 2)
                e_k = round(c_start + ((k_idx + 1) * step), 2)
                if e_k <= s_k:
                    e_k = round(s_k + 0.05, 2)
                resolved[i + k_idx]["start"] = s_k
                resolved[i + k_idx]["end"] = e_k
            i = j
        else:
            i += 1

    # Pass 2: Resolve overlapping spans so no clip is occluded
    for i in range(len(resolved) - 1):
        curr_e = float(resolved[i]["end"])
        nxt_s = float(resolved[i + 1]["start"])
        nxt_e = float(resolved[i + 1]["end"])
        if nxt_s < curr_e:
            if nxt_e > curr_e:
                resolved[i + 1]["start"] = round(curr_e, 2)
            else:
                curr_s = float(resolved[i]["start"])
                span = curr_e - curr_s
                mid = round(curr_s + (span / 2.0), 2)
                resolved[i]["end"] = mid
                resolved[i + 1]["start"] = mid
                resolved[i + 1]["end"] = round(curr_e, 2)

    return resolved


def compose_broll_video(
    original_video_path: Path | str,
    broll_placements: List[Dict[str, Any]],
    output_path: Path | str,
    temp_dir: Path | str,
    progress_callback: Optional[Callable[[float, str], None]] = None,
    timeout: int = 180,
) -> Path:
    """
    Integrate selected B-roll clips into the original video at specified timeline intervals.

    - Overlays the B-roll footage during each clip's [start, end] window.
    - Fits B-roll footage to the original video's resolution and aspect ratio (centered with letterboxing).
    - Preserves the original video's audio track continuously.
    - Preserves the original video's resolution, frame rate, and aspect ratio.

    Args:
        original_video_path: Path to the original source video.
        broll_placements: List of placement dicts with 'clip', 'start', and 'end'.
        output_path: Destination path for the generated video file.
        temp_dir: Temporary directory for downloaded stock clips and intermediate files.
        progress_callback: Optional callback receiving (progress_ratio: float, status_message: str).
        timeout: Maximum seconds to wait for FFmpeg to finish rendering.

    Returns:
        Path to the rendered output MP4 file.

    Raises:
        FileNotFoundError: If original video does not exist.
        ValueError: If placements or timestamps are invalid.
        RuntimeError: If FFmpeg encoding fails.
    """
    orig_path = Path(original_video_path)
    if not orig_path.exists() or not orig_path.is_file():
        raise FileNotFoundError(f"Original video file not found: {orig_path}")

    if not broll_placements or not isinstance(broll_placements, list):
        raise ValueError("At least one B-roll clip placement must be provided.")

    temp_dir = Path(temp_dir)
    temp_dir.mkdir(parents=True, exist_ok=True)
    out_path = Path(output_path)
    out_path.parent.mkdir(parents=True, exist_ok=True)

    if progress_callback:
        progress_callback(0.05, "Analyzing original video metadata...")

    meta = validate_video_file(orig_path, check_decode=True)
    orig_w = int(meta.get("width") or 1280)
    orig_h = int(meta.get("height") or 720)
    safe_fps = max(5.0, min(60.0, float(meta.get("fps") or 24.0)))
    orig_dur = float(meta.get("duration") or 0.0)
    target_w, target_h = compute_target_resolution(orig_w, orig_h, max_dimension=1920)

    # Validate and acquire each B-roll clip file (isolating single bad stock assets when fallbacks exist)
    prepared_placements = []
    acquisition_errors: List[str] = []
    total_clips = len(broll_placements)

    for idx, p in enumerate(broll_placements):
        if not isinstance(p, dict):
            continue

        clip_data = p.get("clip")
        if not clip_data or not isinstance(clip_data, dict):
            raise ValueError(f"Placement #{idx + 1} is missing valid stock clip data.")

        raw_start = float(p.get("start", 0.0))
        raw_end = float(p.get("end", 0.0))

        if raw_start >= raw_end:
            raise ValueError(
                f"Invalid B-roll placement #{idx + 1}: start timestamp ({raw_start:.2f}s) "
                f"must be strictly before end timestamp ({raw_end:.2f}s)."
            )

        if (raw_end - raw_start) < 0.1:
            raise ValueError(
                f"B-roll placement #{idx + 1} duration is too short (minimum 0.1s required)."
            )

        start_time = max(0.0, raw_start)
        end_time = max(start_time + 0.1, raw_end)
        if orig_dur > 0:
            if start_time >= orig_dur:
                start_time = max(0.0, orig_dur - 0.2)
            end_time = min(end_time, orig_dur)
            if start_time >= end_time:
                start_time = max(0.0, round(end_time - 0.1, 2))
            if (end_time - start_time) < 0.1:
                continue

        if progress_callback:
            dl_progress = 0.10 + (0.25 * ((idx + 1) / total_clips))
            clip_name = clip_data.get("keyword") or f"Clip #{clip_data.get('id', idx + 1)}"
            progress_callback(dl_progress, f"Downloading & preparing {clip_name}...")

        is_image = str(clip_data.get("media_type") or "video").lower() == "image"
        try:
            local_clip_file = (
                download_stock_image(clip_data, temp_dir)
                if is_image
                else download_stock_clip(clip_data, temp_dir)
            )
        except Exception as exc:
            clip_id = clip_data.get("id", idx + 1)
            logger.warning(
                "Skipping unavailable or invalid B-roll asset #%s: %s",
                clip_id,
                exc,
            )
            acquisition_errors.append(f"Clip #{clip_id}: {exc}")
            continue

        prepared_placements.append({
            "file": local_clip_file,
            "media_type": "image" if is_image else "video",
            "start": round(start_time, 2),
            "end": round(end_time, 2),
            "clip_id": clip_data.get("id", idx + 1),
        })

    if not prepared_placements:
        if acquisition_errors:
            raise RuntimeError(
                "All selected B-roll assets failed validation or download: "
                + "; ".join(acquisition_errors[:3])
            )
        raise ValueError("No valid B-roll clip placements could be prepared.")

    # De-collide & partition any overlapping placement intervals so no clip is occluded
    prepared_placements = resolve_placement_overlaps(prepared_placements, total_duration=orig_dur)
    prepared_placements.sort(key=lambda x: x["start"])

    if progress_callback:
        progress_callback(0.40, "Building video timeline and FFmpeg filter graph...")

    ffmpeg_exe = get_ffmpeg_executable()

    # Build FFmpeg command inputs with bounded decoder/filter thread memory
    cmd = [
        ffmpeg_exe,
        "-y",
        "-loglevel", "error",
        "-threads", "2",
        "-filter_threads", "1",
        "-filter_complex_threads", "1",
        "-i", str(orig_path),  # Input 0: original video
    ]

    for p in prepared_placements:
        clip_dur = max(0.2, float(p["end"]) - float(p["start"]))
        if p.get("media_type") == "image":
            cmd.extend(["-loop", "1", "-t", f"{clip_dur:.2f}", "-i", str(p["file"])])
        else:
            cmd.extend(["-stream_loop", "-1", "-t", f"{clip_dur:.2f}", "-i", str(p["file"])])

    # Normalize main video stream (even dimensions, constant FPS, square SAR, yuv420p)
    filter_parts = [
        f"[0:v]scale={target_w}:{target_h}:force_original_aspect_ratio=decrease,"
        f"pad={target_w}:{target_h}:(ow-iw)/2:(oh-ih)/2,setsar=1,fps={safe_fps:.3f},"
        f"format=yuv420p,setpts=PTS-STARTPTS[basev]"
    ]
    for k, p in enumerate(prepared_placements, start=1):
        s = p["start"]
        # Scale & pad B-roll to match original video dimensions, normalized SAR & FPS, shifted PTS
        filter_parts.append(
            f"[{k}:v]scale={target_w}:{target_h}:force_original_aspect_ratio=decrease,"
            f"pad={target_w}:{target_h}:(ow-iw)/2:(oh-ih)/2,setsar=1,fps={safe_fps:.3f},"
            f"format=yuv420p,setpts=PTS-STARTPTS+{s}/TB[broll{k}]"
        )

    # Chain overlay filters sequentially onto normalized base track
    last_v = "[basev]"
    for k, p in enumerate(prepared_placements, start=1):
        s = p["start"]
        e = p["end"]
        out_v = f"[tmp{k}]" if k < len(prepared_placements) else "[outv]"
        filter_parts.append(
            f"{last_v}[broll{k}]overlay=0:0:enable='between(t,{s},{e})':eof_action=pass{out_v}"
        )
        last_v = out_v

    filter_complex = ";".join(filter_parts)

    cmd.extend([
        "-filter_complex", filter_complex,
        "-map", "[outv]",
        "-map", "0:a:0?",         # Preserve primary original audio stream if present
        "-c:v", "libx264",
        "-preset", "ultrafast",   # Fast render for interactive web UI
        "-tune", "fastdecode",
        "-crf", "23",
        "-threads", "2",
        "-pix_fmt", "yuv420p",    # Standard web-compatible pixel format
        "-c:a", "aac",
        "-b:a", "192k",
        "-ac", "2",
        "-ar", "44100",
        "-movflags", "+faststart",
        "-shortest",
        str(out_path),
    ])

    if progress_callback:
        progress_callback(0.55, "Rendering final video with B-roll cutaways...")

    _run_ffmpeg_command(cmd, out_path, timeout=timeout, error_label="FFmpeg B-roll rendering")
    if progress_callback:
        progress_callback(1.0, "Video generation complete!")
    return out_path


def _run_ffmpeg_command(
    cmd: List[str],
    out_path: Path,
    *,
    timeout: int = 240,
    error_label: str = "FFmpeg rendering",
) -> Path:
    """Execute FFmpeg command, validate non-empty output, and clean failed artifacts."""
    try:
        proc = subprocess.run(
            cmd,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
            timeout=timeout,
        )

        if proc.returncode != 0:
            stderr_text = proc.stderr if proc.stderr else "Unknown FFmpeg error"
            raise RuntimeError(f"{error_label} failed ({proc.returncode}): {stderr_text[:500]}")

        if not out_path.exists() or out_path.stat().st_size == 0:
            raise RuntimeError(f"{error_label} finished but generated output file is empty.")

        validate_video_file(out_path, check_decode=True)
        return out_path
    except subprocess.TimeoutExpired as e:
        safe_unlink(out_path)
        raise TimeoutError(f"Video rendering timed out after {timeout} seconds.") from e
    except Exception:
        safe_unlink(out_path)
        raise


def _build_scale_filter(width: int, height: int, fit_mode: str) -> str:
    if fit_mode == "contain":
        return (
            f"scale={width}:{height}:force_original_aspect_ratio=decrease,"
            f"pad={width}:{height}:(ow-iw)/2:(oh-ih)/2:color=black"
        )
    return (
        f"scale={width}:{height}:force_original_aspect_ratio=increase,"
        f"crop={width}:{height}"
    )


def compose_mixed_media_video(
    original_video_path: Path | str,
    timeline_segments: List[Dict[str, Any]],
    output_path: Path | str,
    temp_dir: Path | str,
    *,
    preserve_original_audio: bool = True,
    progress_callback: Optional[Callable[[float, str], None]] = None,
    timeout: int = 240,
) -> Path:
    """
    Compose a mixed-media sequence containing original video slices, stock videos,
    stock images, optional intro title card, and optional thank-you outro card.

    Normalizes every segment to identical resolution, frame rate, SAR=1, yuv420p,
    and 44.1kHz stereo audio (preserving original audio slices in sync while
    generating clean silence for image/card/stock-video segments).
    """
    orig_path = Path(original_video_path)
    if not orig_path.exists() or not orig_path.is_file():
        raise FileNotFoundError(f"Original video file not found: {orig_path}")
    if not timeline_segments:
        raise ValueError("Timeline must contain at least one segment.")

    temp_dir = Path(temp_dir)
    temp_dir.mkdir(parents=True, exist_ok=True)
    out_path = Path(output_path)
    out_path.parent.mkdir(parents=True, exist_ok=True)

    if progress_callback:
        progress_callback(0.08, "Preparing media and analyzing original video...")

    meta = validate_video_file(orig_path, check_decode=True)
    orig_w = int(meta.get("width") or 1280)
    orig_h = int(meta.get("height") or 720)
    orig_fps = max(5.0, min(60.0, float(meta.get("fps") or 24.0)))
    orig_dur = float(meta.get("duration") or 0.0)
    target_w, target_h = compute_target_resolution(orig_w, orig_h, max_dimension=1920)
    orig_has_audio = bool(preserve_original_audio and has_audio_stream(orig_path))

    ordered = sorted(timeline_segments, key=lambda s: int(s.get("order", 0) or 0))
    total_segs = len(ordered)
    prepared: List[Dict[str, Any]] = []
    segment_errors: List[str] = []

    for idx, seg in enumerate(ordered):
        seg_type = str(seg.get("segment_type") or "")
        seg_id = str(seg.get("segment_id") or f"seg_{idx + 1}")
        fit_mode = str(seg.get("fit_mode") or "cover")
        transition = str(seg.get("transition") or "none")
        dur = max(0.1, round(float(seg.get("duration") or 4.0), 2))
        start_time = max(0.0, round(float(seg.get("start_time") or 0.0), 2))

        if progress_callback:
            pct = 0.12 + (0.35 * ((idx + 1) / total_segs))
            label = seg.get("title") or seg.get("keyword") or seg_type.replace("_", " ")
            progress_callback(pct, f"Downloading & preparing {label}...")

        if seg_type in {"intro_card", "thank_you_card"}:
            bg_img_path: Optional[Path] = None
            src_url = seg.get("source_url") or seg.get("thumbnail_url")
            if src_url:
                bg_img_path = download_stock_image(
                    {
                        "id": seg.get("source_asset_id") or seg_id,
                        "download_url": seg.get("source_url"),
                        "thumbnail_url": seg.get("thumbnail_url"),
                        "local_path": seg.get("local_path"),
                    },
                    temp_dir,
                )
            card_png = temp_dir / f"card_{idx}_{re.sub(r'[^a-zA-Z0-9_-]', '_', seg_id)}.png"
            render_title_card_image(
                title=str(seg.get("title") or ("Welcome" if seg_type == "intro_card" else "Thank You for Watching")),
                subtitle=seg.get("subtitle"),
                width=target_w,
                height=target_h,
                output_path=card_png,
                background_image_path=bg_img_path,
                fit_mode=fit_mode,
                background_color=str(seg.get("background_color") or "#14151F"),
                attribution=seg.get("attribution"),
            )
            prepared.append({
                "kind": "image",
                "file": card_png,
                "duration": dur,
                "fit_mode": "contain",  # Already rendered to exact target dimensions
                "transition": transition,
                "has_source_audio": False,
            })

        elif seg_type == "stock_image":
            try:
                img_file = download_stock_image(
                    {
                        "id": seg.get("source_asset_id") or seg_id,
                        "download_url": seg.get("source_url"),
                        "thumbnail_url": seg.get("thumbnail_url"),
                        "local_path": seg.get("local_path"),
                    },
                    temp_dir,
                )
            except Exception as exc:
                logger.warning("Skipping invalid stock image segment '%s': %s", seg_id, exc)
                segment_errors.append(f"Image '{seg_id}': {exc}")
                continue
            prepared.append({
                "kind": "image",
                "file": img_file,
                "duration": dur,
                "fit_mode": fit_mode,
                "transition": transition,
                "has_source_audio": False,
            })

        elif seg_type == "stock_video":
            try:
                vid_file = download_stock_clip(
                    {
                        "id": seg.get("source_asset_id") or seg_id,
                        "download_url": seg.get("source_url"),
                        "preview_url": seg.get("preview_url"),
                        "local_path": seg.get("local_path"),
                    },
                    temp_dir,
                )
            except Exception as exc:
                logger.warning("Skipping invalid stock video segment '%s': %s", seg_id, exc)
                segment_errors.append(f"Stock video '{seg_id}': {exc}")
                continue
            prepared.append({
                "kind": "stock_video",
                "file": vid_file,
                "duration": dur,
                "fit_mode": fit_mode,
                "transition": transition,
                "has_source_audio": False,
            })

        elif seg_type == "original_video":
            effective_dur = dur
            if orig_dur > 0:
                if start_time >= orig_dur:
                    start_time = max(0.0, round(orig_dur - 0.2, 2))
                remaining = max(0.1, round(orig_dur - start_time, 2))
                effective_dur = min(dur, remaining)
            prepared.append({
                "kind": "original_video",
                "file": orig_path,
                "start_time": start_time,
                "duration": effective_dur,
                "fit_mode": "contain",
                "transition": transition,
                "has_source_audio": orig_has_audio,
            })
        else:
            raise ValueError(f"Unsupported segment_type '{seg_type}'.")

    if not prepared:
        if segment_errors:
            raise RuntimeError(
                "No valid mixed-media segments could be prepared: " + "; ".join(segment_errors[:3])
            )
        raise ValueError("Timeline must contain at least one valid playable segment.")

    if progress_callback:
        progress_callback(0.55, "Composing mixed-media timeline segments...")

    ffmpeg_exe = get_ffmpeg_executable()
    cmd = [
        ffmpeg_exe,
        "-y",
        "-loglevel", "error",
        "-threads", "2",
        "-filter_threads", "1",
        "-filter_complex_threads", "1",
    ]
    filter_parts: List[str] = []

    for idx, item in enumerate(prepared):
        dur = item["duration"]
        kind = item["kind"]
        if kind == "image":
            cmd.extend(["-loop", "1", "-t", f"{dur:.3f}", "-i", str(item["file"])])
        elif kind == "stock_video":
            cmd.extend(["-stream_loop", "-1", "-t", f"{dur:.3f}", "-i", str(item["file"])])
        else:
            st = float(item.get("start_time", 0.0))
            if st > 0.0:
                cmd.extend(["-ss", f"{st:.3f}"])
            cmd.extend(["-t", f"{dur:.3f}", "-i", str(item["file"])])

        scale_expr = _build_scale_filter(target_w, target_h, item["fit_mode"])
        v_chain = (
            f"[{idx}:v]{scale_expr},setsar=1,fps={orig_fps:.3f},"
            f"format=yuv420p,trim=duration={dur:.3f},setpts=PTS-STARTPTS"
        )
        if item.get("transition") == "fade" and dur >= 1.0:
            fade_out_start = max(0.0, dur - 0.35)
            v_chain += f",fade=t=in:st=0:d=0.35,fade=t=out:st={fade_out_start:.3f}:d=0.35"
        filter_parts.append(f"{v_chain}[v{idx}]")

        if orig_has_audio:
            if item["has_source_audio"]:
                filter_parts.append(
                    f"[{idx}:a]aresample=async=1:first_pts=0,"
                    f"aformat=sample_fmts=fltp:sample_rates=44100:channel_layouts=stereo,"
                    f"apad,atrim=0:{dur:.3f},asetpts=PTS-STARTPTS[a{idx}]"
                )
            else:
                filter_parts.append(
                    f"anullsrc=channel_layout=stereo:sample_rate=44100,"
                    f"atrim=0:{dur:.3f},asetpts=PTS-STARTPTS[a{idx}]"
                )

    n = len(prepared)
    if orig_has_audio:
        concat_inputs = "".join(f"[v{i}][a{i}]" for i in range(n))
        filter_parts.append(f"{concat_inputs}concat=n={n}:v=1:a=1[outv][outa]")
    else:
        concat_inputs = "".join(f"[v{i}]" for i in range(n))
        filter_parts.append(f"{concat_inputs}concat=n={n}:v=1:a=0[outv]")

    cmd.extend(["-filter_complex", ";".join(filter_parts), "-map", "[outv]"])
    if orig_has_audio:
        cmd.extend(["-map", "[outa]", "-c:a", "aac", "-b:a", "192k"])

    cmd.extend([
        "-c:v", "libx264",
        "-preset", "ultrafast",
        "-tune", "fastdecode",
        "-crf", "23",
        "-threads", "2",
        "-pix_fmt", "yuv420p",
        "-movflags", "+faststart",
        str(out_path),
    ])

    if progress_callback:
        progress_callback(0.72, "Encoding final mixed-media video...")

    _run_ffmpeg_command(cmd, out_path, timeout=timeout, error_label="FFmpeg mixed-media composition")

    if progress_callback:
        progress_callback(0.90, "Finalizing rendered video output...")

    return out_path
