from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass, field
from datetime import datetime, timezone
import logging
from pathlib import Path
import shutil
from threading import Lock, Semaphore
from typing import Any, Callable, Dict, List, Optional
import uuid

import cv2

from config.settings import Settings, get_settings
from core.utils import get_job_dir
from core.video_io import get_video_metadata, process_video
from schemas.processing import BLUR_STRENGTH_MAP, BlurLevel, EffectType, JobStatus
from services.storage_service import B2StorageService, StorageValidationError
from services.video_service import VideoService

logger = logging.getLogger("aideo.processing")


@dataclass
class JobRecord:
    job_id: str
    job_type: str  # "video_effect" | "transcription" | "broll_compose"
    status: JobStatus = JobStatus.QUEUED
    progress: int = 0
    message: str = "Job queued"
    video_id: Optional[str] = None
    output_video_id: Optional[str] = None
    segments: Optional[List[Dict[str, Any]]] = None
    error: Optional[str] = None
    created_at: str = field(default_factory=lambda: datetime.now(timezone.utc).isoformat())
    updated_at: str = field(default_factory=lambda: datetime.now(timezone.utc).isoformat())


class ProcessingService:
    """
    Coordinates bounded asynchronous video processing jobs backed by Backblaze B2
    and ephemeral local job directories.

    Designed behind an explicit job-store interface so an external queue/worker
    (e.g., Redis + RQ/Celery) can replace the in-memory store later.
    """

    def __init__(
        self,
        settings: Optional[Settings] = None,
        storage: Optional[B2StorageService] = None,
        video_service: Optional[VideoService] = None,
    ):
        self._explicit_settings = settings
        self.storage = storage or B2StorageService(settings=settings)
        self.video_service = video_service or VideoService(settings=settings, storage=self.storage)
        self._jobs: Dict[str, JobRecord] = {}
        self._lock = Lock()
        max_jobs = self.settings.MAX_CONCURRENT_JOBS
        self._concurrency_semaphore = Semaphore(max_jobs)
        self._executor = ThreadPoolExecutor(
            max_workers=max_jobs,
            thread_name_prefix="aideo-worker",
        )

    @property
    def settings(self) -> Settings:
        return self._explicit_settings if self._explicit_settings is not None else get_settings()

    def create_job(self, job_type: str, video_id: Optional[str], message: str) -> JobRecord:
        job_id = f"job_{uuid.uuid4().hex[:14]}"
        rec = JobRecord(
            job_id=job_id,
            job_type=job_type,
            status=JobStatus.QUEUED,
            progress=0,
            message=message,
            video_id=video_id,
        )
        with self._lock:
            self._jobs[job_id] = rec
        logger.info("Processing job created job_id=%s type=%s video_id=%s", job_id, job_type, video_id)
        return rec

    def update_job(
        self,
        job_id: str,
        *,
        status: Optional[JobStatus] = None,
        progress: Optional[int] = None,
        message: Optional[str] = None,
        output_video_id: Optional[str] = None,
        segments: Optional[List[Dict[str, Any]]] = None,
        error: Optional[str] = None,
    ) -> None:
        with self._lock:
            rec = self._jobs.get(job_id)
            if not rec:
                return
            if status is not None:
                rec.status = status
            if progress is not None:
                rec.progress = max(0, min(100, int(progress)))
            if message is not None:
                rec.message = message
            if output_video_id is not None:
                rec.output_video_id = output_video_id
            if segments is not None:
                rec.segments = segments
            if error is not None:
                rec.error = error
            rec.updated_at = datetime.now(timezone.utc).isoformat()

    def get_job(self, job_id: str) -> JobRecord:
        with self._lock:
            rec = self._jobs.get(job_id)
        if not rec:
            raise KeyError(f"Processing job '{job_id}' was not found.")
        return rec

    def submit_background_task(self, fn: Callable[..., None], *args: Any, **kwargs: Any) -> None:
        self._executor.submit(fn, *args, **kwargs)

    @staticmethod
    def cleanup_job_dir(job_dir: Path) -> None:
        try:
            if job_dir.exists():
                shutil.rmtree(job_dir, ignore_errors=True)
        except Exception as exc:
            logger.warning("Failed to clean up temporary job dir %s: %s", job_dir, exc)

    def start_video_effect_job(
        self,
        video_id: str,
        effect: EffectType,
        blur_level: BlurLevel = BlurLevel.MEDIUM,
        blur_strength: Optional[int] = None,
        background_image_key: Optional[str] = None,
    ) -> JobRecord:
        source_record = self.video_service.get_record(video_id)

        if effect == EffectType.REPLACE and not background_image_key:
            raise StorageValidationError(
                "A background image must be uploaded when using the Replace Background effect."
            )

        validated_bg_key: Optional[str] = None
        if effect == EffectType.REPLACE and background_image_key:
            validated_bg_key = self.storage.validate_object_key(
                background_image_key,
                required_prefix="uploads/",
            )

        resolved_blur = (
            blur_strength
            if blur_strength is not None
            else BLUR_STRENGTH_MAP.get(blur_level, 51)
        )
        if resolved_blur % 2 == 0:
            resolved_blur += 1

        job = self.create_job(
            job_type="video_effect",
            video_id=source_record.video_id,
            message="Queued for AI background processing",
        )

        self.submit_background_task(
            self._run_video_effect_worker,
            job.job_id,
            source_record.video_id,
            effect.value,
            resolved_blur,
            validated_bg_key,
        )
        return job

    def _run_video_effect_worker(
        self,
        job_id: str,
        video_id: str,
        effect_code: str,
        blur_strength: int,
        bg_image_key: Optional[str],
    ) -> None:
        job_dir = get_job_dir(self.settings.TEMP_DIR, job_id)
        acquired = False
        try:
            self._concurrency_semaphore.acquire()
            acquired = True

            source_record = self.video_service.get_record(video_id)
            self.update_job(
                job_id,
                status=JobStatus.PROCESSING,
                progress=3,
                message="Retrieving source video from cloud storage...",
            )

            source_ext = Path(source_record.filename).suffix or ".mp4"
            local_input = job_dir / f"input{source_ext}"
            local_output = job_dir / f"processed_{Path(source_record.filename).stem}.mp4"
            self.storage.download_file(source_record.object_key, local_input)

            bg_image_cv = None
            if effect_code == "replace" and bg_image_key:
                self.update_job(
                    job_id,
                    progress=8,
                    message="Retrieving custom background image...",
                )
                bg_ext = Path(bg_image_key).suffix or ".png"
                local_bg = job_dir / f"background{bg_ext}"
                self.storage.download_file(bg_image_key, local_bg)
                bg_image_cv = cv2.imread(str(local_bg), cv2.IMREAD_COLOR)
                if bg_image_cv is None:
                    raise ValueError("Could not decode uploaded background image.")

            self.update_job(
                job_id,
                progress=10,
                message="Applying AI person segmentation and background effects...",
            )

            last_reported = 10

            def on_frame_progress(ratio: float) -> None:
                nonlocal last_reported
                pct = 10 + int(max(0.0, min(1.0, float(ratio))) * 80)
                if pct > last_reported:
                    last_reported = pct
                    self.update_job(
                        job_id,
                        progress=pct,
                        message=f"Processing video frames ({int(ratio * 100)}%)...",
                    )

            process_video(
                input_path=local_input,
                output_path=local_output,
                effect=effect_code,
                bg_image=bg_image_cv,
                blur_strength=blur_strength,
                progress_callback=on_frame_progress,
                max_duration_seconds=self.settings.MAX_VIDEO_DURATION_SECONDS,
            )

            if not local_output.exists() or local_output.stat().st_size == 0:
                raise RuntimeError("Processed output video file was not generated.")

            self.update_job(
                job_id,
                progress=92,
                message="Uploading processed video to cloud storage...",
            )

            out_meta = get_video_metadata(local_output)
            out_size = local_output.stat().st_size
            output_key = self.storage.build_processed_key(job_id, extension=".mp4")
            self.storage.upload_file(local_output, output_key, content_type="video/mp4")

            output_video_id = self.storage.new_identifier("vid")
            self.video_service.register_processed_video(
                video_id=output_video_id,
                object_key=output_key,
                source_record=source_record,
                size_bytes=out_size,
                metadata=out_meta,
                effect_applied=effect_code,
                prefix_type="processed",
            )

            self.update_job(
                job_id,
                status=JobStatus.COMPLETED,
                progress=100,
                message="Video processing completed successfully.",
                output_video_id=output_video_id,
            )
            logger.info("Completed video_effect job=%s output_video_id=%s", job_id, output_video_id)

        except Exception as exc:
            logger.exception("Video processing failed for job=%s: %s", job_id, exc)
            self.update_job(
                job_id,
                status=JobStatus.FAILED,
                message="Video processing failed.",
                error=str(exc),
            )
        finally:
            if acquired:
                self._concurrency_semaphore.release()
            self.cleanup_job_dir(job_dir)
