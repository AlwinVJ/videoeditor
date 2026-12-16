import logging
from pathlib import Path
from typing import Any, Dict, List, Optional

from config.settings import Settings, get_settings
from core.keywords import generate_keywords_from_transcript
from core.pipeline import compose_broll_video, compose_mixed_media_video
from core.stock import (
    calculate_clip_placements,
    calculate_timeline_percentages,
    match_clip_to_transcript,
    merge_mixed_media_results,
    search_pixabay_images,
    search_pixabay_videos,
    search_stock_footage,
    search_stock_images,
)
from core.transcription import transcribe_video
from core.utils import get_job_dir
from core.video_io import get_video_metadata
from schemas.processing import JobStatus
from services.processing_service import JobRecord, ProcessingService, WorkspaceDeletionConflictError
from services.storage_service import B2StorageService
from services.video_service import VideoService

logger = logging.getLogger("aideo.broll")


class TranscriptionAndBrollService:
    """
    Coordinates AI transcription (Groq Whisper), AI keyword extraction (Groq LLM),
    Pixabay stock footage search (suggested + manual), placement calculation, and
    asynchronous B-roll FFmpeg composition backed by Backblaze B2.
    """

    def __init__(
        self,
        settings: Optional[Settings] = None,
        storage: Optional[B2StorageService] = None,
        video_service: Optional[VideoService] = None,
        processing_service: Optional[ProcessingService] = None,
    ):
        self._explicit_settings = settings
        self.storage = storage or B2StorageService(settings=settings)
        self.video_service = video_service or VideoService(settings=settings, storage=self.storage)
        self.processing_service = processing_service or ProcessingService(
            settings=settings,
            storage=self.storage,
            video_service=self.video_service,
        )

    @property
    def settings(self) -> Settings:
        return self._explicit_settings if self._explicit_settings is not None else get_settings()

    def start_transcription_job(self, video_id: str) -> JobRecord:
        if self.video_service.is_deleting_video(video_id):
            raise WorkspaceDeletionConflictError(
                f"Cannot start transcription while video '{video_id}' is being deleted."
            )
        source_record = self.video_service.get_record(video_id)
        job = self.processing_service.create_job(
            job_type="transcription",
            video_id=source_record.video_id,
            message="Queued for audio extraction and Groq Whisper transcription",
        )
        self.processing_service.submit_background_task(
            self._run_transcription_worker,
            job.job_id,
            source_record.video_id,
            job_id=job.job_id,
        )
        return job

    def _run_transcription_worker(self, job_id: str, video_id: str) -> None:
        job_dir: Optional[Path] = None
        acquired = False
        try:
            acquired = self.processing_service.acquire_worker_slot(job_id)
            if not acquired:
                return

            job_dir = get_job_dir(self.settings.TEMP_DIR, job_id)
            source_record = self.video_service.get_record(video_id)
            self.processing_service.update_job(
                job_id,
                status=JobStatus.PROCESSING,
                progress=15,
                message="Downloading video from cloud storage for audio extraction...",
            )

            ext = Path(source_record.filename).suffix or ".mp4"
            local_video = job_dir / f"source{ext}"
            self.storage.download_file(source_record.object_key, local_video)

            self.processing_service.update_job(
                job_id,
                progress=45,
                message="Extracting speech audio and transcribing via Groq Whisper...",
            )

            segments = transcribe_video(
                video_path=local_video,
                temp_dir=job_dir,
                api_key=self.settings.GROQ_API_KEY,
            )

            self.processing_service.cleanup_job_dir(job_dir)
            self.processing_service.update_job(
                job_id,
                status=JobStatus.COMPLETED,
                stage="completed",
                progress=100,
                message=f"Transcription complete ({len(segments)} segments).",
                segments=segments,
            )
            logger.info("Completed transcription job=%s segments=%d", job_id, len(segments))

        except Exception as exc:
            logger.exception("Transcription failed for job=%s: %s", job_id, exc)
            if job_dir is not None:
                self.processing_service.cleanup_job_dir(job_dir)
            self.processing_service.update_job(
                job_id,
                status=JobStatus.FAILED,
                stage="failed",
                message="Transcription failed.",
                error=str(exc),
                can_retry_from_source=True,
            )
        finally:
            if job_dir is not None:
                self.processing_service.cleanup_job_dir(job_dir)
            if acquired:
                self.processing_service._concurrency_semaphore.release()

    def generate_keywords(self, transcript: List[Dict[str, Any]]) -> List[str]:
        return generate_keywords_from_transcript(
            transcript=transcript,
            api_key=self.settings.GROQ_API_KEY,
        )

    @staticmethod
    def _attach_placement_preview(
        clips: List[Dict[str, Any]],
        transcript: Optional[List[Dict[str, Any]]],
        video_duration: float,
        source_type: str,
    ) -> List[Dict[str, Any]]:
        enriched: List[Dict[str, Any]] = []
        for clip in clips:
            item = dict(clip)
            item["source_type"] = source_type
            match = match_clip_to_transcript(str(item.get("keyword", "")), transcript)
            if match:
                l_pct, w_pct = calculate_timeline_percentages(
                    match["start"], match["end"], video_duration
                )
                item["suggested_placement"] = {
                    "segment_index": match["segment_index"],
                    "start": match["start"],
                    "end": match["end"],
                    "duration": match["duration"],
                    "text": match["text"],
                    "left_pct": l_pct,
                    "width_pct": w_pct,
                }
            else:
                item["suggested_placement"] = None
            enriched.append(item)
        return enriched

    def search_suggested_stock(
        self,
        keywords: List[str],
        transcript: Optional[List[Dict[str, Any]]] = None,
        video_duration: float = 0.0,
        max_results: int = 12,
        media_type: str = "video",
    ) -> List[Dict[str, Any]]:
        normalized_type = (media_type or "video").strip().lower()
        if normalized_type == "image":
            clips = search_stock_images(
                keywords=keywords,
                api_key=self.settings.PIXABAY_API_KEY,
                max_results=max_results,
            )
        elif normalized_type == "all":
            half = max(3, (max_results + 1) // 2)
            videos = search_stock_footage(
                keywords=keywords,
                api_key=self.settings.PIXABAY_API_KEY,
                max_results=half,
            )
            images = search_stock_images(
                keywords=keywords,
                api_key=self.settings.PIXABAY_API_KEY,
                max_results=half,
            )
            clips = merge_mixed_media_results(videos, images, max_results=max_results)
        else:
            clips = search_stock_footage(
                keywords=keywords,
                api_key=self.settings.PIXABAY_API_KEY,
                max_results=max_results,
            )
        return self._attach_placement_preview(
            clips, transcript, video_duration, source_type="suggested"
        )

    def search_manual_stock(
        self,
        query: str,
        transcript: Optional[List[Dict[str, Any]]] = None,
        video_duration: float = 0.0,
        per_page: int = 8,
        page: int = 1,
        media_type: str = "video",
    ) -> List[Dict[str, Any]]:
        normalized_type = (media_type or "video").strip().lower()
        if normalized_type == "image":
            clips = search_pixabay_images(
                query=query,
                api_key=self.settings.PIXABAY_API_KEY,
                per_page=per_page,
                page=page,
            )
        elif normalized_type == "all":
            half = max(3, (per_page + 1) // 2)
            videos = search_pixabay_videos(
                query=query,
                api_key=self.settings.PIXABAY_API_KEY,
                per_page=half,
                page=page,
            )
            images = search_pixabay_images(
                query=query,
                api_key=self.settings.PIXABAY_API_KEY,
                per_page=half,
                page=page,
            )
            clips = merge_mixed_media_results(videos, images, max_results=per_page)
        else:
            clips = search_pixabay_videos(
                query=query,
                api_key=self.settings.PIXABAY_API_KEY,
                per_page=per_page,
                page=page,
            )
        return self._attach_placement_preview(
            clips, transcript, video_duration, source_type="manual"
        )

    @staticmethod
    def calculate_placements(
        clips: List[Dict[str, Any]],
        transcript: Optional[List[Dict[str, Any]]] = None,
        video_duration: float = 0.0,
    ) -> List[Dict[str, Any]]:
        return calculate_clip_placements(
            clips=clips,
            transcript=transcript,
            total_duration=video_duration,
        )

    @staticmethod
    def _build_title_card_segment(
        card_type: str,
        card_cfg: Dict[str, Any],
    ) -> Dict[str, Any]:
        title = str(card_cfg.get("title") or "").strip()
        if not title:
            label = "Intro card title" if card_type == "intro_card" else "Thank-you card text"
            raise ValueError(f"{label} is required when the card is enabled.")
        subtitle = str(card_cfg.get("subtitle") or "").strip()
        duration = round(float(card_cfg.get("duration") or 4.0), 2)
        if duration < 1.0 or duration > 30.0:
            raise ValueError(f"{card_type} duration must be between 1.0 and 30.0 seconds.")
        return {
            "segment_id": f"{card_type}_main",
            "segment_type": card_type,
            "order": 0,
            "source_asset_id": str(card_cfg.get("image_id") or card_type),
            "source_url": str(card_cfg.get("image_url") or "").strip() or None,
            "thumbnail_url": str(card_cfg.get("thumbnail_url") or card_cfg.get("image_url") or "").strip() or None,
            "title": title,
            "subtitle": subtitle or None,
            "start_time": 0.0,
            "duration": duration,
            "fit_mode": card_cfg.get("fit_mode") or "cover",
            "transition": card_cfg.get("transition") or "none",
            "provider": "pixabay" if card_cfg.get("image_url") else "aideo",
            "attribution": card_cfg.get("attribution"),
            "background_color": card_cfg.get("background_color") or "#14151F",
        }

    def build_mixed_media_timeline(
        self,
        video_id: str,
        segments: List[Dict[str, Any]],
        intro: Optional[Dict[str, Any]] = None,
        outro: Optional[Dict[str, Any]] = None,
    ) -> Dict[str, Any]:
        """
        Validate and normalize a mixed-media timeline combining original video segments,
        stock videos, stock images, optional intro card (always first), and optional
        thank-you card (always last).
        """
        source_record = self.video_service.get_record(video_id)
        source_meta = source_record.metadata or {}
        source_dur = float(source_meta.get("duration") or 0.0)
        source_w = int(source_meta.get("width") or 0) or None
        source_h = int(source_meta.get("height") or 0) or None

        body_segments: List[Dict[str, Any]] = []
        seen_ids = set()

        ordered_input = sorted(
            [dict(s) for s in (segments or [])],
            key=lambda item: int(item.get("order", 0) or 0),
        )

        for idx, seg in enumerate(ordered_input):
            seg_type = str(seg.get("segment_type") or "").strip()
            if seg_type in {"intro_card", "thank_you_card"}:
                # Intro/outro cards are placed strictly via intro/outro config unless explicitly standalone
                if (seg_type == "intro_card" and intro and intro.get("enabled")) or (
                    seg_type == "thank_you_card" and outro and outro.get("enabled")
                ):
                    continue

            seg_id = str(seg.get("segment_id") or f"seg_{idx + 1}").strip()
            if seg_id in seen_ids:
                raise ValueError(f"Duplicate segment_id '{seg_id}' in timeline.")
            seen_ids.add(seg_id)

            duration = round(float(seg.get("duration") or 0.0), 2)
            if duration <= 0.0:
                raise ValueError(f"Segment '{seg_id}' must have a positive duration.")

            start_time = round(float(seg.get("start_time") or 0.0), 2)
            if start_time < 0.0:
                raise ValueError(f"Segment '{seg_id}' start_time cannot be negative.")

            if seg_type in {"stock_video", "stock_image"}:
                src_url = str(seg.get("source_url") or "").strip()
                if not src_url:
                    raise ValueError(
                        f"Stock media segment '{seg_id}' ({seg_type}) is missing a valid source_url."
                    )

            if seg_type == "original_video":
                if not seg.get("source_asset_id"):
                    seg["source_asset_id"] = source_record.video_id
                if source_dur > 0 and start_time >= source_dur:
                    raise ValueError(
                        f"Original video segment '{seg_id}' start_time ({start_time:.1f}s) "
                        f"exceeds video duration ({source_dur:.1f}s)."
                    )
                if not seg.get("width") and source_w:
                    seg["width"] = source_w
                if not seg.get("height") and source_h:
                    seg["height"] = source_h
                if not seg.get("title"):
                    seg["title"] = source_record.filename

            w_val = int(seg.get("width") or 0) or None
            h_val = int(seg.get("height") or 0) or None
            if w_val and h_val and not seg.get("aspect_ratio"):
                seg["aspect_ratio"] = f"{w_val}:{h_val}"

            seg["segment_id"] = seg_id
            seg["start_time"] = start_time
            seg["duration"] = duration
            seg["fit_mode"] = seg.get("fit_mode") or "cover"
            seg["transition"] = seg.get("transition") or "none"
            body_segments.append(seg)

        final_segments: List[Dict[str, Any]] = []
        if intro and intro.get("enabled"):
            final_segments.append(self._build_title_card_segment("intro_card", intro))

        final_segments.extend(body_segments)

        if outro and outro.get("enabled"):
            final_segments.append(self._build_title_card_segment("thank_you_card", outro))

        if not final_segments:
            raise ValueError(
                "Timeline must contain at least one segment or an enabled intro/thank-you card."
            )

        cursor = 0.0
        for order_idx, item in enumerate(final_segments):
            item["order"] = order_idx
            item["timeline_start"] = round(cursor, 2)
            cursor += float(item["duration"])
            item["timeline_end"] = round(cursor, 2)

        total_duration = round(cursor, 2)
        if total_duration > self.settings.MAX_VIDEO_DURATION_SECONDS:
            raise ValueError(
                f"Total timeline duration ({total_duration:.1f}s) exceeds the "
                f"{self.settings.MAX_VIDEO_DURATION_SECONDS:.0f}s maximum processing limit."
            )

        return {
            "video_id": source_record.video_id,
            "segments": final_segments,
            "total_duration": total_duration,
            "segment_count": len(final_segments),
        }

    def start_broll_compose_job(
        self,
        video_id: str,
        placements: List[Dict[str, Any]],
    ) -> JobRecord:
        if self.video_service.is_deleting_video(video_id):
            raise WorkspaceDeletionConflictError(
                f"Cannot start B-roll composition while video '{video_id}' is being deleted."
            )
        source_record = self.video_service.get_record(video_id)
        if not placements:
            raise ValueError("At least one B-roll clip placement must be provided.")

        for idx, p in enumerate(placements):
            if float(p.get("start", 0.0)) >= float(p.get("end", 0.0)):
                raise ValueError(
                    f"Placement #{idx + 1}: start timestamp must be strictly before end timestamp."
                )

        job = self.processing_service.create_job(
            job_type="broll_compose",
            video_id=source_record.video_id,
            message="Queued for B-roll timeline composition",
        )
        self.processing_service.submit_background_task(
            self._run_composition_worker,
            job.job_id,
            source_record.video_id,
            lambda local_input, local_output, clips_dir, on_progress: compose_broll_video(
                original_video_path=local_input,
                broll_placements=placements,
                output_path=local_output,
                temp_dir=clips_dir,
                progress_callback=on_progress,
            ),
            "broll",
            job_id=job.job_id,
        )
        return job

    def start_mixed_media_job(
        self,
        video_id: str,
        segments: List[Dict[str, Any]],
        intro: Optional[Dict[str, Any]] = None,
        outro: Optional[Dict[str, Any]] = None,
        preserve_original_audio: bool = True,
    ) -> JobRecord:
        if self.video_service.is_deleting_video(video_id):
            raise WorkspaceDeletionConflictError(
                f"Cannot start mixed-media processing while video '{video_id}' is being deleted."
            )
        normalized = self.build_mixed_media_timeline(
            video_id=video_id,
            segments=segments,
            intro=intro,
            outro=outro,
        )
        timeline_segments = normalized["segments"]
        job = self.processing_service.create_job(
            job_type="broll_compose",
            video_id=normalized["video_id"],
            message="Queued for mixed-media timeline composition",
        )
        self.processing_service.submit_background_task(
            self._run_composition_worker,
            job.job_id,
            normalized["video_id"],
            lambda local_input, local_output, clips_dir, on_progress: compose_mixed_media_video(
                original_video_path=local_input,
                timeline_segments=timeline_segments,
                output_path=local_output,
                temp_dir=clips_dir,
                preserve_original_audio=preserve_original_audio,
                progress_callback=on_progress,
            ),
            "mixed_media",
            job_id=job.job_id,
        )
        return job

    def _run_composition_worker(
        self,
        job_id: str,
        video_id: str,
        render_fn: Any,
        effect_applied: str,
    ) -> None:
        job_dir: Optional[Path] = None
        acquired = False
        try:
            acquired = self.processing_service.acquire_worker_slot(job_id)
            if not acquired:
                return

            job_dir = get_job_dir(self.settings.TEMP_DIR, job_id)
            source_record = self.video_service.get_record(video_id)
            self.processing_service.update_job(
                job_id,
                status=JobStatus.PROCESSING,
                stage="downloading",
                progress=5,
                message="Preparing media and retrieving target video from cloud storage...",
                job_dir_path=str(job_dir),
            )

            ext = Path(source_record.filename).suffix or ".mp4"
            local_input = job_dir / f"source{ext}"
            local_output = job_dir / f"broll_{Path(source_record.filename).stem}.mp4"
            clips_dir = job_dir / "clips"
            self.storage.download_file(source_record.object_key, local_input)

            def on_compose_progress(ratio: float, status_msg: str) -> None:
                pct = 10 + int(max(0.0, min(1.0, float(ratio))) * 80)
                self.processing_service.update_job(
                    job_id,
                    stage="processing",
                    progress=pct,
                    message=status_msg,
                )

            render_fn(local_input, local_output, clips_dir, on_compose_progress)

            if not local_output.exists() or local_output.stat().st_size == 0:
                raise RuntimeError("Rendered mixed-media output video file was not generated.")

            output_key = self.storage.build_processed_key(job_id, extension=".mp4")
            output_video_id = self.processing_service.upload_and_finalize_output(
                job_id=job_id,
                job_dir=job_dir,
                source_record=source_record,
                local_output=local_output,
                output_key=output_key,
                effect_applied=effect_applied,
                prefix_type="broll",
                upload_message="Uploading final video to cloud storage...",
                completed_message="Mixed-media video generation complete!",
                cleanup_intermediates=[local_input, clips_dir],
            )
            logger.info("Completed %s job=%s output_video_id=%s", effect_applied, job_id, output_video_id)

        except Exception as exc:
            logger.exception("Composition failed for job=%s: %s", job_id, exc)
            self.processing_service.handle_job_failure(
                job_id,
                job_dir or (self.settings.TEMP_DIR / "jobs" / job_id),
                exc,
                default_message="Video composition failed.",
            )
        finally:
            if acquired:
                self.processing_service._concurrency_semaphore.release()
