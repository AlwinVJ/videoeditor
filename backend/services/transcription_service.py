import logging
from pathlib import Path
from typing import Any, Dict, List, Optional

from config.settings import Settings, get_settings
from core.keywords import generate_keywords_from_transcript
from core.pipeline import compose_broll_video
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
from services.processing_service import JobRecord, ProcessingService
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
        )
        return job

    def _run_transcription_worker(self, job_id: str, video_id: str) -> None:
        job_dir = get_job_dir(self.settings.TEMP_DIR, job_id)
        acquired = False
        try:
            self.processing_service._concurrency_semaphore.acquire()
            acquired = True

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

            self.processing_service.update_job(
                job_id,
                status=JobStatus.COMPLETED,
                progress=100,
                message=f"Transcription complete ({len(segments)} segments).",
                segments=segments,
            )
            logger.info("Completed transcription job=%s segments=%d", job_id, len(segments))

        except Exception as exc:
            logger.exception("Transcription failed for job=%s: %s", job_id, exc)
            self.processing_service.update_job(
                job_id,
                status=JobStatus.FAILED,
                message="Transcription failed.",
                error=str(exc),
            )
        finally:
            if acquired:
                self.processing_service._concurrency_semaphore.release()
            self.processing_service.cleanup_job_dir(job_dir)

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

    def start_broll_compose_job(
        self,
        video_id: str,
        placements: List[Dict[str, Any]],
    ) -> JobRecord:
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
            self._run_broll_compose_worker,
            job.job_id,
            source_record.video_id,
            placements,
        )
        return job

    def _run_broll_compose_worker(
        self,
        job_id: str,
        video_id: str,
        placements: List[Dict[str, Any]],
    ) -> None:
        job_dir = get_job_dir(self.settings.TEMP_DIR, job_id)
        acquired = False
        try:
            self.processing_service._concurrency_semaphore.acquire()
            acquired = True

            source_record = self.video_service.get_record(video_id)
            self.processing_service.update_job(
                job_id,
                status=JobStatus.PROCESSING,
                stage="downloading",
                progress=5,
                message="Retrieving target video from cloud storage...",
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

            compose_broll_video(
                original_video_path=local_input,
                broll_placements=placements,
                output_path=local_output,
                temp_dir=clips_dir,
                progress_callback=on_compose_progress,
            )

            if not local_output.exists() or local_output.stat().st_size == 0:
                raise RuntimeError("B-roll rendered output video file was not generated.")

            output_key = self.storage.build_processed_key(job_id, extension=".mp4")
            output_video_id = self.processing_service.upload_and_finalize_output(
                job_id=job_id,
                job_dir=job_dir,
                source_record=source_record,
                local_output=local_output,
                output_key=output_key,
                effect_applied="broll",
                prefix_type="broll",
                upload_message="Uploading final B-roll video to cloud storage...",
                completed_message="B-roll video generation complete!",
                cleanup_intermediates=[local_input, clips_dir],
            )
            logger.info("Completed broll_compose job=%s output_video_id=%s", job_id, output_video_id)

        except Exception as exc:
            logger.exception("B-roll composition failed for job=%s: %s", job_id, exc)
            self.processing_service.handle_job_failure(
                job_id,
                job_dir,
                exc,
                default_message="B-roll video generation failed.",
            )
        finally:
            if acquired:
                self.processing_service._concurrency_semaphore.release()
