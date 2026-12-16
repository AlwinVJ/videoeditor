from concurrent.futures import Future, ThreadPoolExecutor
from dataclasses import dataclass, field
from datetime import datetime, timezone
import logging
from pathlib import Path
import re
import shutil
from threading import Lock, Semaphore
from typing import Any, Callable, Dict, Iterable, List, Optional, Set
import uuid

import cv2

from config.settings import Settings, get_settings
from core.utils import clear_temp_directory, get_job_dir, safe_unlink
from core.video_io import get_video_metadata, process_video, validate_video_file
from schemas.processing import BLUR_STRENGTH_MAP, BlurLevel, EffectType, JobStatus
from services.storage_service import (
    ALLOWED_PREFIXES,
    B2StorageService,
    StorageNotFoundError,
    StorageValidationError,
)
from services.video_service import VideoRecord, VideoService

logger = logging.getLogger("aideo.processing")


class ActiveProcessingJobError(RuntimeError):
    """Raised when an overlapping active processing job already exists for a video."""


class WorkspaceDeletionConflictError(RuntimeError):
    """Raised when attempting to delete a video workspace while a job is actively running."""


class WorkspaceResetCancelledError(RuntimeError):
    """Raised internally when a worker detects that a full workspace reset has invalidated its run."""


class WorkspaceResetPartialError(RuntimeError):
    """Raised when one or more cloud objects or multipart uploads failed during workspace reset."""

    def __init__(
        self,
        *,
        deleted_keys: List[str],
        failed: List[Dict[str, str]],
        failed_multipart: Optional[List[Dict[str, str]]] = None,
        aborted_multipart_count: int = 0,
        permission_denied: bool = False,
    ) -> None:
        self.deleted_keys = deleted_keys
        self.failed = failed
        self.failed_keys = sorted({item["object_key"] for item in failed if item.get("object_key")})
        self.failed_multipart = failed_multipart or []
        self.aborted_multipart_count = aborted_multipart_count
        self.permission_denied = permission_denied
        super().__init__(
            f"Workspace reset could not remove {len(self.failed_keys)} object(s) "
            f"and {len(self.failed_multipart)} multipart upload(s)."
        )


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
    blur_level: Optional[str] = None
    blur_strength: Optional[int] = None
    output_prefix_type: str = "processed"
    job_dir_path: Optional[str] = None
    background_image_key: Optional[str] = None
    background_video_id: Optional[str] = None
    interrupted: bool = False
    can_retry_from_source: bool = False
    rendering_completed: bool = False
    output_persisted: bool = False
    preview_available: bool = False
    download_available: bool = False
    delivery_error: Optional[str] = None
    cancelled: bool = False
    workspace_generation: int = 0
    _last_persisted_progress: int = field(default=-1, repr=False)
    _last_persisted_status: Optional[str] = field(default=None, repr=False)
    _last_persisted_stage: Optional[str] = field(default=None, repr=False)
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
        self._resetting = False
        self._workspace_generation = 0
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

    @staticmethod
    def _job_state_key(job_id: str) -> str:
        safe = re.sub(r"[^a-zA-Z0-9_-]", "", job_id)
        return f"temporary/state/jobs/{safe}.json"

    @staticmethod
    def _video_latest_job_key(video_id: str) -> str:
        safe = re.sub(r"[^a-zA-Z0-9_-]", "", video_id)
        return f"temporary/state/video_latest_job/{safe}.json"

    def _persist_job_state(self, rec: JobRecord, *, force: bool = False) -> None:
        with self._lock:
            if self._resetting or rec.cancelled or rec.workspace_generation != self._workspace_generation:
                return
        status_val = rec.status.value if isinstance(rec.status, JobStatus) else str(rec.status)
        if not force:
            same_state = (
                rec._last_persisted_status == status_val
                and rec._last_persisted_stage == rec.stage
            )
            progress_delta = abs(rec.progress - rec._last_persisted_progress)
            if same_state and progress_delta < 25:
                return
        payload = {
            "job_id": rec.job_id,
            "job_type": rec.job_type,
            "status": status_val,
            "stage": rec.stage,
            "progress": rec.progress,
            "message": rec.message,
            "video_id": rec.video_id,
            "output_video_id": rec.output_video_id,
            "segments": rec.segments,
            "error": rec.error,
            "upload_retryable": rec.upload_retryable,
            "output_object_key": rec.output_object_key,
            "output_size_bytes": rec.output_size_bytes,
            "output_metadata": rec.output_metadata,
            "effect_applied": rec.effect_applied,
            "blur_level": rec.blur_level,
            "blur_strength": rec.blur_strength,
            "output_prefix_type": rec.output_prefix_type,
            "background_image_key": rec.background_image_key,
            "background_video_id": rec.background_video_id,
            "interrupted": rec.interrupted,
            "can_retry_from_source": rec.can_retry_from_source,
            "rendering_completed": rec.rendering_completed,
            "output_persisted": rec.output_persisted,
            "preview_available": rec.preview_available,
            "download_available": rec.download_available,
            "delivery_error": rec.delivery_error,
            "created_at": rec.created_at,
            "updated_at": rec.updated_at,
        }
        try:
            self.storage.put_json_object(self._job_state_key(rec.job_id), payload)
            if rec.job_type == "video_effect" and rec.video_id:
                self.storage.put_json_object(
                    self._video_latest_job_key(rec.video_id),
                    {"job_id": rec.job_id, "updated_at": rec.updated_at},
                )
            rec._last_persisted_progress = rec.progress
            rec._last_persisted_status = status_val
            rec._last_persisted_stage = rec.stage
        except Exception:
            pass

    def _hydrate_job_from_storage(self, job_id: str) -> Optional[JobRecord]:
        data = self.storage.get_json_object(self._job_state_key(job_id))
        if not data or data.get("job_id") != job_id:
            return None
        try:
            status_enum = JobStatus(str(data.get("status") or "failed"))
        except ValueError:
            status_enum = JobStatus.FAILED

        job_type = str(data.get("job_type") or "video_effect")
        video_id = data.get("video_id")
        stage = data.get("stage") or "queued"
        message = str(data.get("message") or "")
        error = data.get("error")
        interrupted = bool(data.get("interrupted", False))
        can_retry = bool(data.get("can_retry_from_source", False))

        # Single-pass FFmpeg pipelines do not support frame-level resume after a worker/server
        # restart; report the interruption truthfully so the client can safely restart from source.
        was_in_flight = status_enum in {JobStatus.QUEUED, JobStatus.PROCESSING}
        if was_in_flight:
            status_enum = JobStatus.FAILED
            stage = "interrupted"
            interrupted = True
            can_retry = bool(video_id) and job_type in {"video_effect", "transcription"}
            message = "Processing was interrupted before completion and must restart from the original video."
            error = (
                "Server processing stopped before completion. Your uploaded video and settings "
                "are preserved so you can retry from the beginning."
            )

        is_completed = status_enum == JobStatus.COMPLETED and bool(data.get("output_video_id"))
        rendering_completed = bool(data.get("rendering_completed", is_completed))
        output_persisted = bool(data.get("output_persisted", is_completed))
        preview_available = bool(data.get("preview_available", is_completed))
        download_available = bool(data.get("download_available", is_completed))
        delivery_error = data.get("delivery_error")
        output_object_key = data.get("output_object_key")
        availability_changed = False

        if is_completed and output_object_key:
            try:
                head_meta = self.storage.head_object(str(output_object_key))
                if int(head_meta.get("content_length", 0) or 0) <= 0:
                    raise StorageNotFoundError("Stored output file is empty.")
            except StorageNotFoundError as exc:
                output_persisted = False
                preview_available = False
                download_available = False
                delivery_error = str(exc)
                availability_changed = True
            except Exception:
                # Preserve recorded flags if B2 is transiently unreachable during hydration
                pass

        rec = JobRecord(
            job_id=job_id,
            job_type=job_type,
            status=status_enum,
            stage=stage,
            progress=int(data.get("progress") or 0),
            message=message,
            video_id=video_id,
            output_video_id=data.get("output_video_id"),
            segments=data.get("segments"),
            error=error,
            upload_retryable=bool(data.get("upload_retryable", False)) and not was_in_flight,
            output_object_key=output_object_key,
            output_size_bytes=data.get("output_size_bytes"),
            output_metadata=data.get("output_metadata"),
            effect_applied=data.get("effect_applied"),
            blur_level=data.get("blur_level"),
            blur_strength=data.get("blur_strength"),
            output_prefix_type=str(data.get("output_prefix_type") or "processed"),
            background_image_key=data.get("background_image_key"),
            background_video_id=data.get("background_video_id"),
            interrupted=interrupted,
            can_retry_from_source=can_retry,
            rendering_completed=rendering_completed,
            output_persisted=output_persisted,
            preview_available=preview_available,
            download_available=download_available,
            delivery_error=delivery_error,
            created_at=str(data.get("created_at") or datetime.now(timezone.utc).isoformat()),
            updated_at=datetime.now(timezone.utc).isoformat()
            if was_in_flight
            else str(data.get("updated_at") or datetime.now(timezone.utc).isoformat()),
        )
        with self._lock:
            self._jobs.setdefault(job_id, rec)
            hydrated = self._jobs[job_id]
        if was_in_flight or availability_changed:
            self._persist_job_state(hydrated, force=True)
        return hydrated

    def create_job(
        self,
        job_type: str,
        video_id: Optional[str],
        message: str,
        *,
        background_image_key: Optional[str] = None,
        background_video_id: Optional[str] = None,
    ) -> JobRecord:
        with self._lock:
            if self._resetting:
                raise WorkspaceDeletionConflictError(
                    "Workspace reset is in progress. Please wait before starting a new job."
                )
            gen = self._workspace_generation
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
            workspace_generation=gen,
        )
        with self._lock:
            if self._resetting or self._workspace_generation != gen:
                raise WorkspaceDeletionConflictError(
                    "Workspace reset is in progress. Please wait before starting a new job."
                )
            self._jobs[job_id] = rec
        self._persist_job_state(rec, force=True)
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
        interrupted: Optional[bool] = None,
        can_retry_from_source: Optional[bool] = None,
        rendering_completed: Optional[bool] = None,
        output_persisted: Optional[bool] = None,
        preview_available: Optional[bool] = None,
        download_available: Optional[bool] = None,
        delivery_error: Optional[str] = None,
        clear_delivery_error: bool = False,
        job_dir_path: Optional[str] = None,
    ) -> None:
        persisted_copy: Optional[JobRecord] = None
        should_force_persist = False
        with self._lock:
            rec = self._jobs.get(job_id)
            if not rec or rec.cancelled or rec.workspace_generation != self._workspace_generation:
                return
            if status is not None and status != rec.status:
                should_force_persist = True
            if stage is not None and stage != rec.stage:
                should_force_persist = True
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
            if interrupted is not None:
                rec.interrupted = interrupted
            if can_retry_from_source is not None:
                rec.can_retry_from_source = can_retry_from_source
            if rendering_completed is not None:
                rec.rendering_completed = rendering_completed
            if output_persisted is not None:
                rec.output_persisted = output_persisted
            if preview_available is not None:
                rec.preview_available = preview_available
            if download_available is not None:
                rec.download_available = download_available
            if clear_delivery_error:
                rec.delivery_error = None
            elif delivery_error is not None:
                rec.delivery_error = delivery_error
            if job_dir_path is not None:
                rec.job_dir_path = job_dir_path
            rec.updated_at = datetime.now(timezone.utc).isoformat()
            persisted_copy = rec
        if persisted_copy is not None:
            self._persist_job_state(persisted_copy, force=should_force_persist)

    def get_job(self, job_id: str) -> JobRecord:
        with self._lock:
            rec = self._jobs.get(job_id)
        if not rec:
            rec = self._hydrate_job_from_storage(job_id)
        if not rec:
            raise KeyError(f"Processing job '{job_id}' was not found.")
        return rec

    def assert_video_ready_for_delivery(self, video_id: str) -> None:
        """
        Ensure a generated output video belongs to a completed, persisted job
        before issuing preview or download responses. Uploaded source videos with no
        output job remain downloadable once verified in storage.
        """
        with self._lock:
            matched = [rec for rec in self._jobs.values() if rec.output_video_id == video_id]
        if not matched:
            return
        matched.sort(key=lambda r: r.updated_at, reverse=True)
        latest = matched[0]
        if latest.status != JobStatus.COMPLETED or not latest.output_persisted:
            raise WorkspaceDeletionConflictError(
                latest.delivery_error
                or "Processed video output is not ready for delivery yet."
            )

    def get_latest_job_for_video(
        self,
        video_id: str,
        job_type: str = "video_effect",
    ) -> Optional[JobRecord]:
        with self._lock:
            candidates = [
                rec
                for rec in self._jobs.values()
                if rec.video_id == video_id and rec.job_type == job_type
            ]
        if candidates:
            active = [c for c in candidates if c.status in {JobStatus.QUEUED, JobStatus.PROCESSING}]
            if active:
                active.sort(key=lambda r: r.updated_at, reverse=True)
                return active[0]
            candidates.sort(key=lambda r: r.updated_at, reverse=True)
            return candidates[0]

        latest_ptr = self.storage.get_json_object(self._video_latest_job_key(video_id))
        if latest_ptr and latest_ptr.get("job_id"):
            try:
                rec = self.get_job(str(latest_ptr["job_id"]))
                if rec.job_type == job_type:
                    return rec
            except KeyError:
                return None
        return None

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
        for rec in matched:
            try:
                self.storage.delete_object(self._job_state_key(rec.job_id), purge_all_versions=True)
            except Exception:
                pass
        for vid in {v for v in video_ids if v}:
            try:
                self.storage.delete_object(self._video_latest_job_key(vid), purge_all_versions=True)
            except Exception:
                pass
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
            if (
                rec is None
                or rec.status == JobStatus.FAILED
                or rec.cancelled
                or rec.workspace_generation != self._workspace_generation
                or self._resetting
                or self._shutting_down
            ):
                self._concurrency_semaphore.release()
                logger.warning("Aborting job_id=%s after slot acquire (cancelled, reset, or shutting down)", job_id)
                return False
        logger.info("Acquired worker slot job_id=%s", job_id)
        return True

    def _assert_job_not_fenced(self, job_id: str) -> None:
        with self._lock:
            rec = self._jobs.get(job_id)
            if (
                self._resetting
                or rec is None
                or rec.cancelled
                or rec.workspace_generation != self._workspace_generation
            ):
                raise WorkspaceResetCancelledError(
                    f"Job '{job_id}' aborted because workspace was reset."
                )

    def reset_workspace(self) -> Dict[str, Any]:
        """
        Permanently delete all application-managed cloud storage objects, multipart uploads,
        in-memory job/video records, and local temporary directories while fencing any
        in-flight workers so deleted outputs cannot be recreated.
        """
        with self._lock:
            if self._resetting:
                raise WorkspaceDeletionConflictError(
                    "Workspace reset is already in progress."
                )
            self._resetting = True
            self._workspace_generation += 1
            cleaned_job_count = len(self._jobs)
            for rec in self._jobs.values():
                rec.cancelled = True
                if rec.status in {JobStatus.QUEUED, JobStatus.PROCESSING}:
                    rec.status = JobStatus.FAILED
                    rec.stage = "cancelled"
                    rec.message = "Cancelled due to workspace reset."
                    rec.error = "Workspace reset cancelled this job."
            futures = list(self._futures.values())

        for fut in futures:
            fut.cancel()

        self.video_service.begin_reset()
        try:
            purge_res = self.storage.purge_prefixes_completely(ALLOWED_PREFIXES)
            if purge_res["failed"] or purge_res["failed_multipart"]:
                raise WorkspaceResetPartialError(
                    deleted_keys=purge_res["deleted_keys"],
                    failed=purge_res["failed"],
                    failed_multipart=purge_res["failed_multipart"],
                    aborted_multipart_count=purge_res["aborted_multipart_count"],
                    permission_denied=purge_res["permission_denied"],
                )

            with self._lock:
                self._jobs.clear()
                self._futures.clear()

            cleaned_video_count = self.video_service.clear_all_state()
            clear_temp_directory(self.settings.TEMP_DIR)

            logger.info(
                "Completed full workspace reset deleted_objects=%d aborted_multipart=%d cleared_jobs=%d cleared_videos=%d",
                len(purge_res["deleted_keys"]),
                purge_res["aborted_multipart_count"],
                cleaned_job_count,
                cleaned_video_count,
            )
            return {
                "reset": True,
                "deleted_keys": purge_res["deleted_keys"],
                "deleted_count": len(purge_res["deleted_keys"]),
                "failed_keys": [],
                "aborted_multipart_count": purge_res["aborted_multipart_count"],
                "cleaned_job_count": cleaned_job_count,
                "cleaned_video_count": cleaned_video_count,
                "message": "Workspace and all cloud storage data have been permanently deleted.",
            }
        finally:
            self.video_service.end_reset()
            with self._lock:
                self._resetting = False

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
        self._assert_job_not_fenced(job_id)
        out_size = self.storage.validate_local_file_for_upload(local_output)
        validated_meta = validate_video_file(local_output, check_decode=True)
        resolved_meta = (
            dict(out_meta)
            if out_meta is not None
            else {
                "width": validated_meta["width"],
                "height": validated_meta["height"],
                "fps": validated_meta["fps"],
                "total_frames": validated_meta["total_frames"],
                "duration": validated_meta["duration"],
            }
        )

        # Free intermediate inputs only after rendered output has passed structural validation
        self._cleanup_intermediate_paths(cleanup_intermediates)
        self._assert_job_not_fenced(job_id)

        self.update_job(
            job_id,
            stage="uploading",
            progress=92,
            message=upload_message,
            upload_retryable=False,
            rendering_completed=True,
            output_persisted=False,
            preview_available=False,
            download_available=False,
            clear_delivery_error=True,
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

        try:
            self._assert_job_not_fenced(job_id)
        except WorkspaceResetCancelledError:
            try:
                self.storage.delete_object(output_key, purge_all_versions=True)
            except Exception:
                pass
            self.cleanup_job_dir(job_dir)
            raise

        self.update_job(
            job_id,
            stage="verifying",
            progress=98,
            message="Verifying uploaded video in cloud storage...",
        )

        output_video_id = self.storage.new_identifier("vid")
        self._assert_job_not_fenced(job_id)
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
            rendering_completed=True,
            output_persisted=True,
            preview_available=True,
            download_available=True,
            clear_delivery_error=True,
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
        if isinstance(exc, WorkspaceResetCancelledError) or (
            rec is not None and (rec.cancelled or rec.workspace_generation != self._workspace_generation)
        ):
            self.cleanup_job_dir(job_dir)
            return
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
                rendering_completed=True,
                output_persisted=False,
                preview_available=False,
                download_available=False,
                delivery_error=str(exc),
            )
        else:
            self.update_job(
                job_id,
                status=JobStatus.FAILED,
                stage="failed",
                message=default_message,
                error=str(exc),
                upload_retryable=False,
                rendering_completed=False,
                output_persisted=False,
                preview_available=False,
                download_available=False,
                delivery_error=str(exc),
                can_retry_from_source=bool(
                    rec
                    and rec.video_id
                    and rec.job_type in {"video_effect", "transcription", "broll_compose"}
                ),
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

    def retry_job_from_source(self, job_id: str) -> JobRecord:
        """
        Safely retry a failed or interrupted job by preserving its source video and settings.
        Returns existing active or completed jobs without creating duplicates.
        """
        rec = self.get_job(job_id)
        if rec.status in {JobStatus.QUEUED, JobStatus.PROCESSING, JobStatus.COMPLETED}:
            return rec
        if rec.upload_retryable and rec.local_output_path:
            out_path = Path(rec.local_output_path)
            if out_path.exists() and out_path.is_file() and out_path.stat().st_size > 0:
                return self.retry_upload_job(job_id)
        if not rec.video_id:
            raise ValueError("Cannot retry job without an associated uploaded video.")

        try:
            effect = EffectType(rec.effect_applied or "blur")
        except ValueError:
            effect = EffectType.BLUR
        try:
            blur_lvl = BlurLevel(rec.blur_level or "medium")
        except ValueError:
            blur_lvl = BlurLevel.MEDIUM

        return self.start_video_effect_job(
            video_id=rec.video_id,
            effect=effect,
            blur_level=blur_lvl,
            blur_strength=rec.blur_strength,
            background_image_key=rec.background_image_key,
        )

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
            if self._resetting:
                raise WorkspaceDeletionConflictError(
                    "Workspace reset is in progress. Please wait before starting processing."
                )
            gen = self._workspace_generation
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
                blur_level=blur_level.value,
                blur_strength=resolved_blur,
                background_image_key=validated_bg_key,
                background_video_id=bg_record.video_id if bg_record else None,
                workspace_generation=gen,
            )
            self._jobs[job_id] = job
        self._persist_job_state(job, force=True)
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
