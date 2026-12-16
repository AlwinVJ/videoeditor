from concurrent.futures import Future, ThreadPoolExecutor
from dataclasses import dataclass, field
from datetime import datetime, timezone
import logging
from pathlib import Path
import shutil
from threading import Lock, Semaphore
from typing import Any, Callable, Dict, Iterable, List, Optional, Set
import uuid

import cv2

from config.settings import Settings, get_settings
from core.utils import get_job_dir, safe_unlink
from core.video_io import get_video_metadata, process_video
from schemas.processing import BLUR_STRENGTH_MAP, BlurLevel, EffectType, JobStatus
from services.storage_service import B2StorageService, StorageValidationError
from services.video_service import VideoRecord, VideoService

logger = logging.getLogger("aideo.processing")


class ActiveProcessingJobError(RuntimeError):
    """Raised when an overlapping active processing job already exists for a video."""


class WorkspaceDeletionConflictError(RuntimeError):
    """Raised when attempting to delete a video workspace while a job is actively running."""


@dataclass
class JobRecord:
    job_id: str
    job_type: str  # "video_effect" | "transcription" | "broll_compose"
    status: JobStatus = JobStatus.QUEUED
    stage: str = "queued"
    progress: int = 0
    message: str = "Job queued"
    video_id: Optional[str] = None
    output_video_id: Optional[str] = None
    segments: Optional[List[Dict[str, Any]]] = None
    error: Optional[str] = None
    upload_retryable: bool = False
    # Internal server-only fields for safe upload retries (never returned in API responses)
    local_output_path: Optional[str] = None
    output_object_key: Optional[str] = None
    output_size_bytes: Optional[int] = None
    output_metadata: Optional[Dict[str, Any]] = None
    effect_applied: Optional[str] = None
    output_prefix_type: str = "processed"
    job_dir_path: Optional[str] = None
    background_image_key: Optional[str] = None
    background_video_id: Optional[str] = None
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
        self._futures: Dict[str, Future] = {}
        self._lock = Lock()
        self._shutting_down = False
        max_jobs = self.settings.MAX_CONCURRENT_JOBS
        # Cap heavy concurrent FFmpeg/MediaPipe work to MAX_CONCURRENT_JOBS while letting
        # queued tasks enter their wrapper thread immediately to log & report wait status.
        self._executor_max_workers = max(2, max_jobs + 2)
        self._concurrency_semaphore = Semaphore(max_jobs)
        self._executor = ThreadPoolExecutor(
            max_workers=self._executor_max_workers,
            thread_name_prefix="aideo-worker",
        )

    @property
    def settings(self) -> Settings:
        return self._explicit_settings if self._explicit_settings is not None else get_settings()

    def create_job(
        self,
        job_type: str,
        video_id: Optional[str],
        message: str,
        *,
        background_image_key: Optional[str] = None,
        background_video_id: Optional[str] = None,
    ) -> JobRecord:
        job_id = f"job_{uuid.uuid4().hex[:14]}"
        rec = JobRecord(
            job_id=job_id,
            job_type=job_type,
            status=JobStatus.QUEUED,
            progress=0,
            message=message,
            video_id=video_id,
            background_image_key=background_image_key,
            background_video_id=background_video_id,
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
        stage: Optional[str] = None,
        progress: Optional[int] = None,
        message: Optional[str] = None,
        output_video_id: Optional[str] = None,
        segments: Optional[List[Dict[str, Any]]] = None,
        error: Optional[str] = None,
        clear_error: bool = False,
        upload_retryable: Optional[bool] = None,
        local_output_path: Optional[str] = None,
        clear_local_output: bool = False,
        output_object_key: Optional[str] = None,
        output_size_bytes: Optional[int] = None,
        output_metadata: Optional[Dict[str, Any]] = None,
        effect_applied: Optional[str] = None,
        output_prefix_type: Optional[str] = None,
        job_dir_path: Optional[str] = None,
    ) -> None:
        with self._lock:
            rec = self._jobs.get(job_id)
            if not rec:
                return
            if status is not None:
                rec.status = status
            if stage is not None:
                rec.stage = stage
            if progress is not None:
                rec.progress = max(0, min(100, int(progress)))
            if message is not None:
                rec.message = message
            if output_video_id is not None:
                rec.output_video_id = output_video_id
            if segments is not None:
                rec.segments = segments
            if clear_error:
                rec.error = None
            elif error is not None:
                rec.error = error
            if upload_retryable is not None:
                rec.upload_retryable = upload_retryable
            if clear_local_output:
                rec.local_output_path = None
            elif local_output_path is not None:
                rec.local_output_path = local_output_path
            if output_object_key is not None:
                rec.output_object_key = output_object_key
            if output_size_bytes is not None:
                rec.output_size_bytes = output_size_bytes
            if output_metadata is not None:
                rec.output_metadata = output_metadata
            if effect_applied is not None:
                rec.effect_applied = effect_applied
            if output_prefix_type is not None:
                rec.output_prefix_type = output_prefix_type
            if job_dir_path is not None:
                rec.job_dir_path = job_dir_path
            rec.updated_at = datetime.now(timezone.utc).isoformat()

    def get_job(self, job_id: str) -> JobRecord:
        with self._lock:
            rec = self._jobs.get(job_id)
        if not rec:
            raise KeyError(f"Processing job '{job_id}' was not found.")
        return rec

    def has_active_job_for_videos(self, video_ids: Iterable[str]) -> Optional[JobRecord]:
        target_ids: Set[str] = {vid for vid in video_ids if vid}
        if not target_ids:
            return None
        with self._lock:
            for rec in self._jobs.values():
                if rec.status in {JobStatus.QUEUED, JobStatus.PROCESSING} and (
                    rec.video_id in target_ids or rec.output_video_id in target_ids
                ):
                    return rec
        return None

    def get_jobs_for_videos(self, video_ids: Iterable[str]) -> List[JobRecord]:
        target_ids: Set[str] = {vid for vid in video_ids if vid}
        if not target_ids:
            return []
        with self._lock:
            return [
                rec
                for rec in self._jobs.values()
                if rec.video_id in target_ids or rec.output_video_id in target_ids
            ]

    def get_referenced_background_keys(self, excluded_job_ids: Iterable[str]) -> Set[str]:
        excluded: Set[str] = set(excluded_job_ids)
        with self._lock:
            return {
                rec.background_image_key
                for rec in self._jobs.values()
                if rec.job_id not in excluded and rec.background_image_key
            }

    def clear_jobs_for_videos(self, video_ids: Iterable[str]) -> int:
        active = self.has_active_job_for_videos(video_ids)
        if active is not None:
            raise WorkspaceDeletionConflictError(
                f"Cannot clear video while processing job '{active.job_id}' is active."
            )
        matched = self.get_jobs_for_videos(video_ids)
        dirs_to_clean: List[Path] = []
        with self._lock:
            for rec in matched:
                self._jobs.pop(rec.job_id, None)
                if rec.job_dir_path:
                    dirs_to_clean.append(Path(rec.job_dir_path))
                elif rec.local_output_path:
                    dirs_to_clean.append(Path(rec.local_output_path).parent)
        for job_dir in dirs_to_clean:
            self.cleanup_job_dir(job_dir)
        return len(matched)

    def _ensure_executor(self) -> ThreadPoolExecutor:
        with self._lock:
            if self._shutting_down:
                raise RuntimeError("Processing service is shutting down.")
            if getattr(self._executor, "_shutdown", False):
                logger.warning("Worker executor was closed unexpectedly; recreating worker pool.")
                self._executor = ThreadPoolExecutor(
                    max_workers=self._executor_max_workers,
                    thread_name_prefix="aideo-worker",
                )
            return self._executor

    def _on_worker_future_done(self, job_id: Optional[str], fut: Future) -> None:
        if job_id:
            with self._lock:
                self._futures.pop(job_id, None)
        if fut.cancelled():
            if job_id:
                rec = self._jobs.get(job_id)
                if rec and rec.status in {JobStatus.QUEUED, JobStatus.PROCESSING}:
                    self.update_job(
                        job_id,
                        status=JobStatus.FAILED,
                        stage="failed",
                        message="Processing job was cancelled before completion.",
                        error="Processing worker task was cancelled.",
                        upload_retryable=False,
                    )
            return

        exc = fut.exception()
        if exc is not None:
            logger.error(
                "Unhandled exception in worker future job_id=%s: %s",
                job_id or "-",
                exc,
                exc_info=exc,
            )
            if job_id:
                rec = self._jobs.get(job_id)
                if rec and rec.status in {JobStatus.QUEUED, JobStatus.PROCESSING}:
                    self.handle_job_failure(
                        job_id,
                        Path(rec.job_dir_path) if rec.job_dir_path else (self.settings.TEMP_DIR / "jobs" / job_id),
                        exc if isinstance(exc, Exception) else RuntimeError(str(exc)),
                        default_message="Video processing worker failed unexpectedly.",
                    )

    def submit_background_task(
        self,
        fn: Callable[..., None],
        *args: Any,
        job_id: Optional[str] = None,
        **kwargs: Any,
    ) -> Future:
        try:
            executor = self._ensure_executor()
            future = executor.submit(fn, *args, **kwargs)
        except Exception as exc:
            logger.exception("Failed to submit background worker job_id=%s: %s", job_id or "-", exc)
            if job_id:
                self.update_job(
                    job_id,
                    status=JobStatus.FAILED,
                    stage="failed",
                    message="Unable to start background processing worker.",
                    error=str(exc),
                    upload_retryable=False,
                )
            raise RuntimeError("Failed to schedule background processing task.") from exc

        if job_id:
            with self._lock:
                self._futures[job_id] = future
        future.add_done_callback(lambda fut: self._on_worker_future_done(job_id, fut))
        logger.info("Submitted background worker task job_id=%s", job_id or "-")
        return future

    def acquire_worker_slot(self, job_id: str) -> bool:
        """
        Acquire the concurrency-bounded processing slot, updating queue wait status
        if another heavy job holds the semaphore. Returns False if job was aborted while waiting.
        """
        logger.info("Worker thread started waiting for slot job_id=%s", job_id)
        if not self._concurrency_semaphore.acquire(blocking=False):
            logger.info("Job job_id=%s queued behind an active worker slot", job_id)
            self.update_job(
                job_id,
                status=JobStatus.QUEUED,
                stage="queued",
                message="Waiting in queue for another processing job to finish...",
            )
            self._concurrency_semaphore.acquire()

        with self._lock:
            rec = self._jobs.get(job_id)
            if rec is None or rec.status == JobStatus.FAILED or self._shutting_down:
                self._concurrency_semaphore.release()
                logger.warning("Aborting job_id=%s after slot acquire (cancelled or shutting down)", job_id)
                return False
        logger.info("Acquired worker slot job_id=%s", job_id)
        return True

    def shutdown(self, wait: bool = False) -> None:
        with self._lock:
            self._shutting_down = True
            active_jobs = [
                rec.job_id
                for rec in self._jobs.values()
                if rec.status in {JobStatus.QUEUED, JobStatus.PROCESSING}
            ]
        for jid in active_jobs:
            self.update_job(
                jid,
                status=JobStatus.FAILED,
                stage="failed",
                message="Processing interrupted due to server shutdown.",
                error="Processing worker stopped because the server shut down.",
            )
        try:
            self._executor.shutdown(wait=wait, cancel_futures=not wait)
        except Exception as exc:
            logger.warning("Error during worker executor shutdown: %s", exc)

    @staticmethod
    def cleanup_job_dir(job_dir: Path) -> None:
        try:
            if job_dir.exists():
                shutil.rmtree(job_dir, ignore_errors=True)
        except Exception as exc:
            logger.warning("Failed to clean up temporary job dir %s: %s", job_dir, exc)

    @staticmethod
    def _cleanup_intermediate_paths(paths: Optional[List[Path]]) -> None:
        for item in paths or []:
            try:
                p = Path(item)
                if p.is_dir():
                    shutil.rmtree(p, ignore_errors=True)
                else:
                    safe_unlink(p)
            except Exception as exc:
                logger.warning("Failed to remove intermediate temp path %s: %s", item, exc)

    def upload_and_finalize_output(
        self,
        *,
        job_id: str,
        job_dir: Path,
        source_record: VideoRecord,
        local_output: Path,
        output_key: str,
        effect_applied: str,
        prefix_type: str,
        upload_message: str,
        completed_message: str,
        cleanup_intermediates: Optional[List[Path]] = None,
        out_meta: Optional[Dict[str, Any]] = None,
    ) -> str:
        """
        Validate a generated output file, remove input/intermediate scratch files,
        upload and verify the output in Backblaze B2, register VideoRecord, and clean up.
        Retains local_output via JobRecord metadata if B2 upload fails so it can be retried.
        """
        out_size = self.storage.validate_local_file_for_upload(local_output)
        resolved_meta = out_meta if out_meta is not None else get_video_metadata(local_output)

        # Free intermediate inputs now that the encoded output is validated on disk
        self._cleanup_intermediate_paths(cleanup_intermediates)

        self.update_job(
            job_id,
            stage="uploading",
            progress=92,
            message=upload_message,
            upload_retryable=False,
            local_output_path=str(local_output),
            output_object_key=output_key,
            output_size_bytes=out_size,
            output_metadata=resolved_meta,
            effect_applied=effect_applied,
            output_prefix_type=prefix_type,
            job_dir_path=str(job_dir),
        )

        upload_result = self.storage.upload_file_verified(
            local_output,
            output_key,
            content_type="video/mp4",
            job_id=job_id,
            input_key=source_record.object_key,
        )

        self.update_job(
            job_id,
            stage="verifying",
            progress=98,
            message="Verifying uploaded video in cloud storage...",
        )

        output_video_id = self.storage.new_identifier("vid")
        self.video_service.register_processed_video(
            video_id=output_video_id,
            object_key=output_key,
            source_record=source_record,
            size_bytes=int(upload_result["size_bytes"]),
            metadata=resolved_meta,
            effect_applied=effect_applied,
            prefix_type=prefix_type,
        )

        self.cleanup_job_dir(job_dir)
        self.update_job(
            job_id,
            status=JobStatus.COMPLETED,
            stage="completed",
            progress=100,
            message=completed_message,
            output_video_id=output_video_id,
            clear_error=True,
            upload_retryable=False,
            clear_local_output=True,
        )
        return output_video_id

    def handle_job_failure(
        self,
        job_id: str,
        job_dir: Path,
        exc: Exception,
        *,
        default_message: str,
    ) -> None:
        """
        Record job failure details. If a valid processed output file already exists on disk,
        retain it for safe upload retry; otherwise clean up the entire job directory.
        """
        rec = self._jobs.get(job_id)
        retained_output = False
        if rec and rec.local_output_path:
            out_path = Path(rec.local_output_path)
            if out_path.exists() and out_path.is_file() and out_path.stat().st_size > 0:
                retained_output = True

        if retained_output:
            self.update_job(
                job_id,
                status=JobStatus.FAILED,
                stage="failed",
                message="Processed video is ready, but cloud storage upload failed.",
                error=str(exc),
                upload_retryable=True,
            )
        else:
            self.update_job(
                job_id,
                status=JobStatus.FAILED,
                stage="failed",
                message=default_message,
                error=str(exc),
                upload_retryable=False,
                clear_local_output=True,
            )
            self.cleanup_job_dir(job_dir)

    def retry_upload_job(self, job_id: str) -> JobRecord:
        rec = self.get_job(job_id)
        if rec.status in {JobStatus.QUEUED, JobStatus.PROCESSING}:
            raise ValueError("Processing or upload is already in progress for this job.")
        if not rec.upload_retryable or not rec.local_output_path:
            raise FileNotFoundError(
                "No retained processed output file is available to retry. Please reprocess the video."
            )
        out_path = Path(rec.local_output_path)
        if not out_path.exists() or not out_path.is_file() or out_path.stat().st_size <= 0:
            self.update_job(job_id, upload_retryable=False, clear_local_output=True)
            raise FileNotFoundError(
                "Retained processed output file is missing or expired. Please reprocess the video."
            )

        self.update_job(
            job_id,
            status=JobStatus.QUEUED,
            stage="uploading",
            progress=92,
            message="Queued to retry cloud storage upload...",
            clear_error=True,
            upload_retryable=False,
        )
        self.submit_background_task(self._run_retry_upload_worker, job_id, job_id=job_id)
        return self.get_job(job_id)

    def _run_retry_upload_worker(self, job_id: str) -> None:
        job_dir: Optional[Path] = None
        acquired = False
        try:
            acquired = self.acquire_worker_slot(job_id)
            if not acquired:
                return

            rec = self.get_job(job_id)
            job_dir = Path(rec.job_dir_path) if rec.job_dir_path else get_job_dir(self.settings.TEMP_DIR, job_id)
            if not rec.video_id or not rec.local_output_path:
                raise FileNotFoundError("Missing job metadata for upload retry.")
            source_record = self.video_service.get_record(rec.video_id)
            local_output = Path(rec.local_output_path)
            output_key = rec.output_object_key or self.storage.build_processed_key(job_id, extension=".mp4")
            effect_applied = rec.effect_applied or ("broll" if rec.job_type == "broll_compose" else "blur")
            prefix_type = rec.output_prefix_type or ("broll" if rec.job_type == "broll_compose" else "processed")

            self.update_job(
                job_id,
                status=JobStatus.PROCESSING,
                stage="uploading",
                progress=92,
                message="Retrying cloud storage upload...",
            )

            output_video_id = self.upload_and_finalize_output(
                job_id=job_id,
                job_dir=job_dir,
                source_record=source_record,
                local_output=local_output,
                output_key=output_key,
                effect_applied=effect_applied,
                prefix_type=prefix_type,
                upload_message="Retrying cloud storage upload...",
                completed_message=(
                    "B-roll video generation complete!"
                    if rec.job_type == "broll_compose"
                    else "Video processing completed successfully."
                ),
                out_meta=rec.output_metadata,
            )
            logger.info("Completed retry upload job=%s output_video_id=%s", job_id, output_video_id)
        except Exception as exc:
            logger.exception("Retry cloud upload failed for job=%s: %s", job_id, exc)
            self.handle_job_failure(
                job_id,
                job_dir or (self.settings.TEMP_DIR / "jobs" / job_id),
                exc,
                default_message="Failed to retry cloud storage upload.",
            )
        finally:
            if acquired:
                self._concurrency_semaphore.release()

    def start_video_effect_job(
        self,
        video_id: str,
        effect: EffectType,
        blur_level: BlurLevel = BlurLevel.MEDIUM,
        blur_strength: Optional[int] = None,
        background_image_key: Optional[str] = None,
    ) -> JobRecord:
        if hasattr(self.video_service, "is_deleting_video") and self.video_service.is_deleting_video(video_id):
            raise WorkspaceDeletionConflictError(
                f"Cannot start processing while video '{video_id}' is being deleted."
            )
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

        bg_record = (
            self.video_service.find_record_by_object_key(validated_bg_key)
            if validated_bg_key
            else None
        )
        if bg_record is not None and hasattr(self.video_service, "link_background_asset"):
            self.video_service.link_background_asset(bg_record.video_id, source_record.video_id)

        with self._lock:
            for existing in self._jobs.values():
                if (
                    existing.video_id == source_record.video_id
                    and existing.job_type == "video_effect"
                    and existing.status in {JobStatus.QUEUED, JobStatus.PROCESSING}
                ):
                    raise ActiveProcessingJobError(
                        f"Processing is already in progress for video '{source_record.video_id}' (job '{existing.job_id}')."
                    )
            job_id = f"job_{uuid.uuid4().hex[:14]}"
            job = JobRecord(
                job_id=job_id,
                job_type="video_effect",
                status=JobStatus.QUEUED,
                progress=0,
                message="Queued for AI background processing",
                video_id=source_record.video_id,
                effect_applied=effect.value,
                background_image_key=validated_bg_key,
                background_video_id=bg_record.video_id if bg_record else None,
            )
            self._jobs[job_id] = job
        logger.info(
            "Processing job created job_id=%s type=video_effect video_id=%s",
            job.job_id,
            source_record.video_id,
        )

        self.submit_background_task(
            self._run_video_effect_worker,
            job.job_id,
            source_record.video_id,
            effect.value,
            resolved_blur,
            validated_bg_key,
            job_id=job.job_id,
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
        job_dir: Optional[Path] = None
        acquired = False
        try:
            acquired = self.acquire_worker_slot(job_id)
            if not acquired:
                return

            job_dir = get_job_dir(self.settings.TEMP_DIR, job_id)
            source_record = self.video_service.get_record(video_id)
            self.update_job(
                job_id,
                status=JobStatus.PROCESSING,
                stage="downloading",
                progress=3,
                message="Retrieving source video from cloud storage...",
                job_dir_path=str(job_dir),
            )

            source_ext = Path(source_record.filename).suffix or ".mp4"
            local_input = job_dir / f"input{source_ext}"
            local_output = job_dir / f"processed_{Path(source_record.filename).stem}.mp4"
            self.storage.download_file(source_record.object_key, local_input)

            cleanup_intermediates: List[Path] = [local_input]
            bg_image_cv = None
            if effect_code == "replace" and bg_image_key:
                self.update_job(
                    job_id,
                    stage="downloading",
                    progress=8,
                    message="Retrieving custom background image...",
                )
                bg_ext = Path(bg_image_key).suffix or ".png"
                local_bg = job_dir / f"background{bg_ext}"
                cleanup_intermediates.append(local_bg)
                self.storage.download_file(bg_image_key, local_bg)
                bg_image_cv = cv2.imread(str(local_bg), cv2.IMREAD_COLOR)
                if bg_image_cv is None:
                    raise ValueError("Could not decode uploaded background image.")

            self.update_job(
                job_id,
                stage="processing",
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
                        stage="processing",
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

            output_key = self.storage.build_processed_key(job_id, extension=".mp4")
            output_video_id = self.upload_and_finalize_output(
                job_id=job_id,
                job_dir=job_dir,
                source_record=source_record,
                local_output=local_output,
                output_key=output_key,
                effect_applied=effect_code,
                prefix_type="processed",
                upload_message="Uploading processed video to cloud storage...",
                completed_message="Video processing completed successfully.",
                cleanup_intermediates=cleanup_intermediates,
            )
            logger.info("Completed video_effect job=%s output_video_id=%s", job_id, output_video_id)

        except Exception as exc:
            logger.exception("Video processing failed for job=%s: %s", job_id, exc)
            self.handle_job_failure(
                job_id,
                job_dir or (self.settings.TEMP_DIR / "jobs" / job_id),
                exc,
                default_message="Video processing failed.",
            )
        finally:
            if acquired:
                self._concurrency_semaphore.release()
