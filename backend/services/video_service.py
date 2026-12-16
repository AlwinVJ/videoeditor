from dataclasses import dataclass, field
from datetime import datetime, timezone
import logging
import math
from pathlib import Path
import re
from threading import Lock
from typing import Any, Dict, List, Optional, Set, Tuple

logger = logging.getLogger("aideo.video")

from config.settings import Settings, get_settings
from core.video_io import get_video_metadata
from schemas.uploads import (
    ALLOWED_IMAGE_CONTENT_TYPES,
    ALLOWED_IMAGE_EXTENSIONS,
    ALLOWED_VIDEO_CONTENT_TYPES,
    ALLOWED_VIDEO_EXTENSIONS,
    VideoMetadataSummary,
)
from services.storage_service import (
    B2StorageService,
    StorageNotFoundError,
    StoragePermissionError,
    StorageRangeError,
    StorageUnavailableError,
    StorageValidationError,
)


def validate_video_container_bytes(header: bytes, extension: str) -> None:
    """
    Validate initial header bytes of an uploaded video against supported container magic signatures
    so renamed executables or corrupt non-video uploads are rejected early.
    """
    if len(header) < 12:
        raise StorageValidationError("Uploaded video file header is too small or corrupted.")
    ext = (extension or "").lower()
    if ext in {".mp4", ".mov"}:
        atom = header[4:8]
        if atom not in {b"ftyp", b"moov", b"mdat", b"wide", b"free", b"skip", b"pnot"}:
            raise StorageValidationError(
                f"Uploaded file content does not match a valid {ext} container header."
            )
    elif ext == ".avi":
        if not (header[:4] == b"RIFF" and header[8:12] == b"AVI "):
            raise StorageValidationError(
                "Uploaded file content does not match a valid .avi RIFF/AVI container header."
            )


def generate_clean_download_filename(file_path_or_name: str | Path) -> str:
    """
    Generate a clean, readable filename for video export downloads.
    Removes timestamps (e.g., _YYYYMMDD_HHMMSS) and random UUID/hex suffixes
    while preserving the module identifier, prefix structure, and extension.
    """
    if not file_path_or_name:
        return "processed_video.mp4"

    path = Path(file_path_or_name)
    stem = path.stem
    ext = path.suffix or ".mp4"

    if stem.startswith("exported_"):
        stem = stem[len("exported_") :]

    clean_stem = re.sub(r"_\d{8}[-_]\d{6}(?:_[a-fA-F0-9]+)?$", "", stem)
    clean_stem = re.sub(
        r"_[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$",
        "",
        clean_stem,
    )
    clean_stem = re.sub(r"_[a-fA-F0-9]{32}$", "", clean_stem)

    if not (clean_stem.startswith("processed_") or clean_stem.startswith("broll_")):
        clean_stem = f"processed_{clean_stem}"

    clean_stem = clean_stem.strip() or "processed_video"
    return f"{clean_stem}{ext}"


class PartialDeletionError(RuntimeError):
    """Raised when one or more cloud objects failed to delete during workspace cleanup."""

    def __init__(
        self,
        video_id: str,
        deleted_keys: List[str],
        failed: List[Dict[str, str]],
        *,
        permission_denied: bool = False,
    ) -> None:
        self.video_id = video_id
        self.deleted_keys = deleted_keys
        self.failed = failed
        self.failed_keys = [item["object_key"] for item in failed]
        self.permission_denied = permission_denied
        first_err = failed[0].get("error", "") if failed else ""
        super().__init__(
            f"Partial cloud storage deletion failure for video '{video_id}': "
            f"{len(self.failed_keys)} object(s) could not be deleted. {first_err}".strip()
        )


@dataclass
class VideoRecord:
    video_id: str
    object_key: str
    filename: str
    download_filename: str
    content_type: str
    size_bytes: int
    asset_kind: str = "video"
    is_processed: bool = False
    source_video_id: Optional[str] = None
    effect_applied: Optional[str] = None
    metadata: Optional[Dict[str, float | int]] = None
    created_at: str = field(default_factory=lambda: datetime.now(timezone.utc).isoformat())


class VideoService:
    """Coordinates video validation, upload verification, metadata lookup, and presigned URLs."""

    def __init__(self, settings: Optional[Settings] = None, storage: Optional[B2StorageService] = None):
        self._explicit_settings = settings
        self.storage = storage or B2StorageService(settings=settings)
        self._records: Dict[str, VideoRecord] = {}
        self._deleted_video_ids: Set[str] = set()
        self._deleting_video_ids: Set[str] = set()
        self._resetting = False
        self._lock = Lock()

    @property
    def settings(self) -> Settings:
        return self._explicit_settings if self._explicit_settings is not None else get_settings()

    def validate_upload_params(
        self,
        filename: str,
        content_type: str,
        size_bytes: int,
        asset_kind: str = "video",
    ) -> None:
        ext = Path(filename).suffix.lower()
        normalized_ct = (content_type or "").split(";")[0].strip().lower()

        if asset_kind == "background_image":
            if ext not in ALLOWED_IMAGE_EXTENSIONS:
                raise StorageValidationError(
                    f"Unsupported image format '{ext or 'unknown'}'. Allowed: {', '.join(sorted(ALLOWED_IMAGE_EXTENSIONS))}"
                )
            if normalized_ct not in ALLOWED_IMAGE_CONTENT_TYPES:
                raise StorageValidationError(
                    f"Unsupported image content-type '{normalized_ct}'."
                )
            max_image_bytes = min(self.settings.max_upload_size_bytes, 25 * 1024 * 1024)
            if size_bytes > max_image_bytes:
                raise StorageValidationError("Background image exceeds 25 MB maximum size.")
        else:
            if ext not in ALLOWED_VIDEO_EXTENSIONS:
                raise StorageValidationError(
                    f"Unsupported video format '{ext or 'unknown'}'. Allowed: {', '.join(sorted(ALLOWED_VIDEO_EXTENSIONS))}"
                )
            if normalized_ct not in ALLOWED_VIDEO_CONTENT_TYPES:
                raise StorageValidationError(
                    f"Unsupported video content-type '{normalized_ct}'."
                )
            if size_bytes > self.settings.max_upload_size_bytes:
                raise StorageValidationError(
                    f"File size exceeds maximum upload limit of {self.settings.MAX_UPLOAD_SIZE_MB} MB."
                )

    def create_presigned_upload(
        self,
        filename: str,
        content_type: str,
        size_bytes: int,
        asset_kind: str = "video",
    ) -> Dict[str, object]:
        if self._resetting:
            from services.processing_service import WorkspaceDeletionConflictError

            raise WorkspaceDeletionConflictError(
                "Workspace reset is in progress. Please wait before uploading a new file."
            )
        self.validate_upload_params(filename, content_type, size_bytes, asset_kind)
        upload_id = self.storage.new_identifier("upl")
        video_id = self.storage.new_identifier("bg" if asset_kind == "background_image" else "vid")
        object_key = self.storage.build_upload_key(video_id, filename, asset_kind=asset_kind)
        upload_url = self.storage.generate_presigned_upload_url(
            object_key=object_key,
            content_type=content_type,
        )
        return {
            "upload_id": upload_id,
            "video_id": video_id,
            "object_key": object_key,
            "upload_url": upload_url,
            "expires_in_seconds": self.settings.PRESIGNED_URL_EXPIRY_SECONDS,
            "required_headers": {"Content-Type": content_type},
        }

    def confirm_upload(
        self,
        video_id: str,
        object_key: str,
        filename: str,
        content_type: str,
        size_bytes: int,
        asset_kind: str = "video",
    ) -> VideoRecord:
        if self._resetting:
            from services.processing_service import WorkspaceDeletionConflictError

            raise WorkspaceDeletionConflictError(
                "Workspace reset is in progress. Please retry after reset finishes."
            )
        self.validate_upload_params(filename, content_type, size_bytes, asset_kind)
        validated_key = self.storage.validate_object_key(object_key, required_prefix="uploads/")

        head = self.storage.head_object(validated_key)
        actual_size = head.get("content_length", 0)
        if actual_size <= 0:
            raise StorageValidationError("Uploaded object is empty in cloud storage.")
        if actual_size > self.settings.max_upload_size_bytes:
            raise StorageValidationError(
                f"Uploaded object size exceeds maximum limit of {self.settings.max_upload_size_display} ({self.settings.MAX_UPLOAD_SIZE_MB} MB)."
            )
        if asset_kind == "background_image" and actual_size > min(self.settings.max_upload_size_bytes, 25 * 1024 * 1024):
            raise StorageValidationError("Uploaded background image exceeds 25 MB maximum size.")

        actual_ct = head.get("content_type") or content_type
        metadata_dict: Optional[Dict[str, float | int]] = None

        if asset_kind == "video":
            header_bytes = self.storage.read_object_range(validated_key, 0, 4095)
            if header_bytes is not None:
                validate_video_container_bytes(header_bytes, Path(filename).suffix.lower())

            # Best-effort header probe via short-lived presigned GET URL so UI gets duration/resolution immediately
            try:
                probe_url = self.storage.generate_presigned_download_url(
                    validated_key,
                    content_type=actual_ct or "video/mp4",
                    as_attachment=False,
                    expires_in=120,
                )
                metadata_dict = get_video_metadata(probe_url)
            except Exception:
                metadata_dict = None

            if metadata_dict:
                if int(metadata_dict.get("width", 0)) <= 0 or int(metadata_dict.get("height", 0)) <= 0:
                    raise StorageValidationError(
                        "Uploaded video does not contain valid frame dimensions."
                    )
                duration = float(metadata_dict.get("duration", 0.0) or 0.0)
                if duration > self.settings.MAX_VIDEO_DURATION_SECONDS:
                    raise StorageValidationError(
                        f"Video duration ({duration:.1f}s) exceeds the {self.settings.MAX_VIDEO_DURATION_SECONDS:.0f}s maximum processing limit."
                    )

        record = VideoRecord(
            video_id=video_id,
            object_key=validated_key,
            filename=filename,
            download_filename=filename,
            content_type=actual_ct,
            size_bytes=actual_size,
            asset_kind=asset_kind,
            is_processed=False,
            metadata=metadata_dict,
        )
        self.save_record(record)
        return record

    def init_multipart_upload(
        self,
        filename: str,
        content_type: str,
        size_bytes: int,
        asset_kind: str = "video",
        requested_part_size_bytes: Optional[int] = None,
    ) -> Dict[str, Any]:
        if self._resetting:
            from services.processing_service import WorkspaceDeletionConflictError

            raise WorkspaceDeletionConflictError(
                "Workspace reset is in progress. Please wait before starting an upload."
            )
        self.validate_upload_params(filename, content_type, size_bytes, asset_kind)
        upload_id = self.storage.new_identifier("upl")
        video_id = self.storage.new_identifier("bg" if asset_kind == "background_image" else "vid")
        object_key = self.storage.build_upload_key(video_id, filename, asset_kind=asset_kind)

        default_part_size = self.settings.multipart_part_size_bytes
        part_size = max(5 * 1024 * 1024, requested_part_size_bytes or default_part_size)
        # Keep total parts <= 10000 for S3/B2 limits
        min_part_for_limit = max(5 * 1024 * 1024, math.ceil(size_bytes / 10000))
        part_size = max(part_size, min_part_for_limit)
        total_parts = max(1, math.ceil(size_bytes / part_size))

        b2_upload_id = self.storage.create_multipart_upload(
            object_key=object_key,
            content_type=content_type,
        )
        logger.info(
            "Created multipart upload session upload_id=%s video_id=%s key=%s size_bytes=%s total_parts=%s",
            upload_id,
            video_id,
            object_key,
            size_bytes,
            total_parts,
        )
        return {
            "upload_id": upload_id,
            "video_id": video_id,
            "object_key": object_key,
            "b2_upload_id": b2_upload_id,
            "part_size_bytes": part_size,
            "total_parts": total_parts,
            "expires_in_seconds": self.settings.PRESIGNED_URL_EXPIRY_SECONDS,
        }

    def presign_multipart_part(
        self,
        object_key: str,
        b2_upload_id: str,
        part_number: int,
    ) -> Dict[str, Any]:
        upload_url = self.storage.generate_presigned_part_url(
            object_key=object_key,
            b2_upload_id=b2_upload_id,
            part_number=part_number,
        )
        return {
            "object_key": object_key,
            "b2_upload_id": b2_upload_id,
            "part_number": part_number,
            "upload_url": upload_url,
            "expires_in_seconds": self.settings.PRESIGNED_URL_EXPIRY_SECONDS,
        }

    def complete_multipart_upload(
        self,
        video_id: str,
        object_key: str,
        b2_upload_id: str,
        filename: str,
        content_type: str,
        size_bytes: int,
        parts: List[Dict[str, Any]],
        asset_kind: str = "video",
    ) -> VideoRecord:
        self.validate_upload_params(filename, content_type, size_bytes, asset_kind)
        self.storage.complete_multipart_upload(
            object_key=object_key,
            b2_upload_id=b2_upload_id,
            parts=parts,
        )
        record = self.confirm_upload(
            video_id=video_id,
            object_key=object_key,
            filename=filename,
            content_type=content_type,
            size_bytes=size_bytes,
            asset_kind=asset_kind,
        )
        if record.size_bytes != size_bytes:
            raise StorageValidationError(
                f"Completed object size ({record.size_bytes} bytes) does not match expected upload size ({size_bytes} bytes)."
            )
        logger.info(
            "Verified completed multipart upload video_id=%s key=%s size_bytes=%s parts=%s",
            video_id,
            object_key,
            record.size_bytes,
            len(parts),
        )
        return record

    def abort_multipart_upload(self, object_key: str, b2_upload_id: str) -> bool:
        aborted = self.storage.abort_multipart_upload(
            object_key=object_key,
            b2_upload_id=b2_upload_id,
        )
        logger.warning(
            "Processed multipart abort request key=%s aborted=%s",
            object_key,
            aborted,
        )
        return aborted

    @staticmethod
    def _state_key_for_video(video_id: str) -> str:
        safe = re.sub(r"[^a-zA-Z0-9_-]", "", video_id)
        return f"temporary/state/videos/{safe}.json"

    def _persist_record_state(self, record: VideoRecord) -> None:
        try:
            self.storage.put_json_object(
                self._state_key_for_video(record.video_id),
                {
                    "video_id": record.video_id,
                    "object_key": record.object_key,
                    "filename": record.filename,
                    "download_filename": record.download_filename,
                    "content_type": record.content_type,
                    "size_bytes": record.size_bytes,
                    "asset_kind": record.asset_kind,
                    "is_processed": record.is_processed,
                    "source_video_id": record.source_video_id,
                    "effect_applied": record.effect_applied,
                    "metadata": record.metadata,
                    "created_at": record.created_at,
                },
            )
        except Exception:
            pass

    def _hydrate_record_state(self, video_id: str) -> Optional[VideoRecord]:
        with self._lock:
            if video_id in self._deleted_video_ids:
                return None
        data = self.storage.get_json_object(self._state_key_for_video(video_id))
        if not data or data.get("video_id") != video_id or not data.get("object_key"):
            return None
        try:
            self.storage.head_object(str(data["object_key"]))
        except Exception:
            return None
        rec = VideoRecord(
            video_id=str(data["video_id"]),
            object_key=str(data["object_key"]),
            filename=str(data.get("filename") or "video.mp4"),
            download_filename=str(data.get("download_filename") or data.get("filename") or "video.mp4"),
            content_type=str(data.get("content_type") or "video/mp4"),
            size_bytes=int(data.get("size_bytes") or 0),
            asset_kind=str(data.get("asset_kind") or "video"),
            is_processed=bool(data.get("is_processed", False)),
            source_video_id=data.get("source_video_id"),
            effect_applied=data.get("effect_applied"),
            metadata=data.get("metadata"),
            created_at=str(data.get("created_at") or datetime.now(timezone.utc).isoformat()),
        )
        with self._lock:
            if video_id in self._deleted_video_ids:
                return None
            self._records.setdefault(video_id, rec)
            return self._records[video_id]

    def begin_reset(self) -> None:
        with self._lock:
            self._resetting = True

    def end_reset(self) -> None:
        with self._lock:
            self._resetting = False

    def clear_all_state(self) -> int:
        with self._lock:
            count = len(self._records)
            self._records.clear()
            self._deleted_video_ids.clear()
            self._deleting_video_ids.clear()
            return count

    def save_record(self, record: VideoRecord) -> None:
        with self._lock:
            if self._resetting:
                return
            self._records[record.video_id] = record
            self._deleted_video_ids.discard(record.video_id)
        self._persist_record_state(record)

    def is_deleting_video(self, video_id: str) -> bool:
        with self._lock:
            return video_id in self._deleting_video_ids

    def link_background_asset(self, background_video_id: str, source_video_id: str) -> None:
        with self._lock:
            bg_rec = self._records.get(background_video_id)
            if bg_rec is not None and bg_rec.asset_kind == "background_image":
                bg_rec.source_video_id = source_video_id

    def get_record(self, video_id: str) -> VideoRecord:
        with self._lock:
            rec = self._records.get(video_id)
        if not rec:
            rec = self._hydrate_record_state(video_id)
        if not rec:
            raise KeyError(f"Video '{video_id}' was not found. It may have expired or been deleted.")
        return rec

    def find_record_by_object_key(self, object_key: str) -> Optional[VideoRecord]:
        with self._lock:
            for rec in self._records.values():
                if rec.object_key == object_key:
                    return rec
        return None

    def register_processed_video(
        self,
        video_id: str,
        object_key: str,
        source_record: VideoRecord,
        size_bytes: int,
        metadata: Optional[Dict[str, float | int]],
        effect_applied: str,
        prefix_type: str = "processed",
    ) -> VideoRecord:
        source_stem = Path(source_record.filename).stem
        raw_name = f"{prefix_type}_{source_stem}.mp4"
        clean_name = generate_clean_download_filename(raw_name)

        record = VideoRecord(
            video_id=video_id,
            object_key=object_key,
            filename=raw_name,
            download_filename=clean_name,
            content_type="video/mp4",
            size_bytes=size_bytes,
            asset_kind="video",
            is_processed=True,
            source_video_id=source_record.video_id,
            effect_applied=effect_applied,
            metadata=metadata,
        )
        self.save_record(record)
        return record

    @staticmethod
    def parse_http_range_header(range_header: Optional[str], total_size: int) -> Optional[Tuple[int, int]]:
        """
        Parse an HTTP Range header ('bytes=start-end', 'bytes=start-', or 'bytes=-suffix').
        Returns inclusive (start, end) byte bounds, None if no Range header was sent,
        or raises StorageRangeError for malformed or unsatisfiable ranges.
        """
        if not range_header or not range_header.strip():
            return None
        if total_size <= 0:
            raise StorageRangeError("Cannot satisfy a byte range request for an empty object.")

        raw = range_header.strip()
        if not raw.lower().startswith("bytes="):
            raise StorageRangeError("Unsupported Range unit; only 'bytes' is supported.")
        spec = raw[6:].strip()
        if "," in spec or "-" not in spec:
            raise StorageRangeError("Multiple or malformed byte ranges are not supported.")

        start_str, end_str = spec.split("-", 1)
        start_str = start_str.strip()
        end_str = end_str.strip()

        if not start_str and not end_str:
            raise StorageRangeError("Empty byte range specification.")

        try:
            if not start_str:
                suffix_len = int(end_str)
                if suffix_len <= 0:
                    raise StorageRangeError("Suffix byte length must be positive.")
                start = max(0, total_size - suffix_len)
                end = total_size - 1
                return start, end

            start = int(start_str)
            if start < 0 or start >= total_size:
                raise StorageRangeError(
                    f"Requested start byte {start} is out of bounds (size={total_size})."
                )
            if not end_str:
                return start, total_size - 1

            end = int(end_str)
            if end < start:
                raise StorageRangeError("Range end byte cannot precede start byte.")
            return start, min(end, total_size - 1)
        except ValueError as exc:
            if isinstance(exc, StorageRangeError):
                raise
            raise StorageRangeError("Invalid numeric byte range.") from exc

    def resolve_stream_target(self, video_id: str) -> Dict[str, Any]:
        """Verify stored record and B2 object availability before streaming or downloading."""
        rec = self.get_record(video_id)
        head_meta = self.storage.head_object(rec.object_key)
        total_size = int(head_meta.get("content_length", 0) or rec.size_bytes or 0)
        if total_size <= 0:
            raise StorageNotFoundError(
                f"Stored video '{video_id}' is empty or missing in cloud storage."
            )
        if rec.size_bytes != total_size:
            rec.size_bytes = total_size
        content_type = str(head_meta.get("content_type") or rec.content_type or "video/mp4")
        return {
            "record": rec,
            "size_bytes": total_size,
            "content_type": content_type,
            "etag": str(head_meta.get("etag") or ""),
        }

    def get_video_details(self, video_id: str) -> Dict[str, object]:
        target = self.resolve_stream_target(video_id)
        rec = target["record"]
        preview_url = self.storage.generate_presigned_download_url(
            rec.object_key,
            content_type=target["content_type"],
            as_attachment=False,
        )
        meta_schema = VideoMetadataSummary(**rec.metadata) if rec.metadata else None
        prefix = rec.object_key.split("/", 1)[0] + "/"
        return {
            "video_id": rec.video_id,
            "filename": rec.filename,
            "download_filename": rec.download_filename,
            "content_type": target["content_type"],
            "size_bytes": target["size_bytes"],
            "storage_prefix": prefix,
            "is_processed": rec.is_processed,
            "source_video_id": rec.source_video_id,
            "effect_applied": rec.effect_applied,
            "metadata": meta_schema,
            "preview_url": preview_url,
            "stream_path": f"/api/videos/{rec.video_id}/stream",
            "download_path": f"/api/videos/{rec.video_id}/download/file",
            "preview_available": True,
            "download_available": True,
            "expires_in_seconds": self.settings.PRESIGNED_URL_EXPIRY_SECONDS,
            "created_at": rec.created_at,
        }

    def get_download_url(self, video_id: str) -> Dict[str, object]:
        target = self.resolve_stream_target(video_id)
        rec = target["record"]
        content_type = str(target["content_type"] or "video/mp4")
        url = self.storage.generate_presigned_download_url(
            rec.object_key,
            download_filename=rec.download_filename,
            content_type=content_type,
            as_attachment=True,
        )
        return {
            "video_id": rec.video_id,
            "download_url": url,
            "download_path": f"/api/videos/{rec.video_id}/download/file",
            "filename": rec.download_filename,
            "content_type": content_type,
            "size_bytes": target["size_bytes"],
            "expires_in_seconds": self.settings.PRESIGNED_URL_EXPIRY_SECONDS,
        }

    @staticmethod
    def _validate_video_id(video_id: str) -> str:
        cleaned = (video_id or "").strip()
        if (
            not cleaned
            or len(cleaned) > 128
            or "/" in cleaned
            or "\\" in cleaned
            or ".." in cleaned
        ):
            raise StorageValidationError("Invalid video identifier.")
        return cleaned

    def delete_video_workspace(
        self,
        video_id: str,
        *,
        processing_service: Optional[Any] = None,
        background_video_id: Optional[str] = None,
        purge_all_versions: bool = True,
    ) -> Dict[str, Any]:
        """
        Delete a video and its associated processed outputs, exclusive background images,
        and job metadata/temp directories safely and idempotently using trusted server metadata.
        """
        validated_video_id = self._validate_video_id(video_id)
        validated_bg_id = (
            self._validate_video_id(background_video_id)
            if background_video_id is not None and background_video_id.strip()
            else None
        )

        from services.processing_service import WorkspaceDeletionConflictError

        acquired_deleting_ids: Set[str] = set()
        try:
            with self._lock:
                if validated_video_id in self._deleting_video_ids:
                    raise WorkspaceDeletionConflictError(
                        f"Deletion is already in progress for video '{validated_video_id}'."
                    )

                target = self._records.get(validated_video_id)
                if target is None:
                    if validated_video_id in self._deleted_video_ids:
                        return {
                            "video_id": validated_video_id,
                            "deleted": True,
                            "already_deleted": True,
                            "deleted_keys": [],
                            "not_found_keys": [],
                            "failed_keys": [],
                            "deleted_video_ids": [],
                            "cleaned_job_count": 0,
                            "message": "Video workspace already deleted.",
                        }
                    raise KeyError(
                        f"Video '{validated_video_id}' was not found. It may have expired or never existed."
                    )

                # 1. Resolve full video lineage (ancestors up to source + all descendants)
                lineage_ids: Set[str] = {target.video_id}
                cursor = target
                while cursor.source_video_id and cursor.source_video_id not in lineage_ids:
                    parent = self._records.get(cursor.source_video_id)
                    if parent is None:
                        break
                    lineage_ids.add(parent.video_id)
                    cursor = parent

                changed = True
                while changed:
                    changed = False
                    for candidate in self._records.values():
                        if (
                            candidate.asset_kind == "video"
                            and candidate.source_video_id in lineage_ids
                            and candidate.video_id not in lineage_ids
                        ):
                            lineage_ids.add(candidate.video_id)
                            changed = True

                if lineage_ids & self._deleting_video_ids:
                    raise WorkspaceDeletionConflictError(
                        f"Deletion is already in progress for video '{validated_video_id}'."
                    )

                records_to_remove: Dict[str, VideoRecord] = {
                    vid: self._records[vid] for vid in lineage_ids if vid in self._records
                }

                # Collect background_image records already linked to lineage via source_video_id
                for candidate in self._records.values():
                    if (
                        candidate.asset_kind == "background_image"
                        and candidate.source_video_id in lineage_ids
                    ):
                        records_to_remove[candidate.video_id] = candidate

                # Lock entire lineage during active deletion
                acquired_deleting_ids = set(lineage_ids)
                self._deleting_video_ids.update(acquired_deleting_ids)

            # 2. Check active processing jobs and collect exclusive background images
            extra_keys: List[str] = []
            if processing_service is not None:
                active_job = processing_service.has_active_job_for_videos(lineage_ids)
                if active_job is not None:
                    raise WorkspaceDeletionConflictError(
                        f"Cannot clear video while processing job '{active_job.job_id}' is active."
                    )

                jobs = processing_service.get_jobs_for_videos(lineage_ids)
                excluded_job_ids = {j.job_id for j in jobs}
                other_bg_keys = processing_service.get_referenced_background_keys(excluded_job_ids)
                for job in jobs:
                    if job.background_image_key and job.background_image_key not in other_bg_keys:
                        extra_keys.append(job.background_image_key)
                    if job.background_video_id:
                        bg_rec = self._records.get(job.background_video_id)
                        if (
                            bg_rec is not None
                            and bg_rec.asset_kind == "background_image"
                            and bg_rec.object_key not in other_bg_keys
                        ):
                            records_to_remove[bg_rec.video_id] = bg_rec
            else:
                other_bg_keys = set()

            # Prevent deleting any background image owned by another video or active job
            for vid, rec in list(records_to_remove.items()):
                if rec.asset_kind == "background_image" and rec.object_key in other_bg_keys:
                    records_to_remove.pop(vid, None)

            if validated_bg_id and validated_bg_id not in records_to_remove:
                with self._lock:
                    bg_rec = self._records.get(validated_bg_id)
                if bg_rec is not None:
                    if bg_rec.asset_kind != "background_image":
                        raise StorageValidationError(
                            f"Asset '{validated_bg_id}' is not a workspace background image."
                        )
                    if bg_rec.source_video_id and bg_rec.source_video_id not in lineage_ids:
                        raise StorageValidationError(
                            f"Background asset '{validated_bg_id}' belongs to another video."
                        )
                    if bg_rec.object_key not in other_bg_keys:
                        records_to_remove[bg_rec.video_id] = bg_rec
                elif validated_bg_id not in self._deleted_video_ids:
                    raise StorageValidationError(
                        f"Referenced background image '{validated_bg_id}' was not found."
                    )

            keys_to_delete: List[str] = [rec.object_key for rec in records_to_remove.values()] + extra_keys
            batch_res = self.storage.delete_objects_batch(
                keys_to_delete,
                purge_all_versions=purge_all_versions,
            )

            succeeded_keys = set(batch_res["deleted_keys"]) | set(batch_res["not_found_keys"])
            deleted_video_ids: List[str] = []
            with self._lock:
                for vid, rec in records_to_remove.items():
                    if rec.object_key in succeeded_keys:
                        self._records.pop(vid, None)
                        self._deleted_video_ids.add(vid)
                        deleted_video_ids.append(vid)

            if batch_res["failed"]:
                all_perm_denied = all(
                    "permission denied" in str(item.get("error", "")).lower()
                    or "accessdenied" in str(item.get("error", "")).lower()
                    for item in batch_res["failed"]
                )
                raise PartialDeletionError(
                    video_id=validated_video_id,
                    deleted_keys=batch_res["deleted_keys"],
                    failed=batch_res["failed"],
                    permission_denied=(all_perm_denied and len(batch_res["deleted_keys"]) == 0),
                )

            cleaned_jobs = 0
            if processing_service is not None:
                cleaned_jobs = processing_service.clear_jobs_for_videos(lineage_ids)

            # Best-effort remove durable metadata manifests without polluting user-facing deleted_keys
            for vid in deleted_video_ids:
                try:
                    self.storage.delete_object(self._state_key_for_video(vid), purge_all_versions=True)
                except Exception:
                    pass

            with self._lock:
                self._deleted_video_ids.add(validated_video_id)

            logger.info(
                "Cleared video workspace video_id=%s deleted_video_ids=%s deleted_keys=%s not_found_keys=%s cleaned_jobs=%s",
                validated_video_id,
                deleted_video_ids,
                batch_res["deleted_keys"],
                batch_res["not_found_keys"],
                cleaned_jobs,
            )
            return {
                "video_id": validated_video_id,
                "deleted": True,
                "already_deleted": len(batch_res["deleted_keys"]) == 0
                and len(batch_res["not_found_keys"]) > 0,
                "deleted_keys": batch_res["deleted_keys"],
                "not_found_keys": batch_res["not_found_keys"],
                "failed_keys": [],
                "deleted_video_ids": deleted_video_ids,
                "cleaned_job_count": cleaned_jobs,
                "message": "Video and associated cloud storage files deleted successfully.",
            }
        finally:
            if acquired_deleting_ids:
                with self._lock:
                    self._deleting_video_ids.difference_update(acquired_deleting_ids)

    def delete_video(self, video_id: str) -> bool:
        self.delete_video_workspace(video_id)
        return True
