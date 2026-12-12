from dataclasses import dataclass, field
from datetime import datetime, timezone
import logging
import math
from pathlib import Path
import re
from threading import Lock
from typing import Any, Dict, List, Optional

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
from services.storage_service import B2StorageService, StorageNotFoundError, StorageValidationError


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

    def save_record(self, record: VideoRecord) -> None:
        with self._lock:
            self._records[record.video_id] = record

    def get_record(self, video_id: str) -> VideoRecord:
        with self._lock:
            rec = self._records.get(video_id)
        if not rec:
            raise KeyError(f"Video '{video_id}' was not found. It may have expired or been deleted.")
        return rec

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

    def get_video_details(self, video_id: str) -> Dict[str, object]:
        rec = self.get_record(video_id)
        preview_url = self.storage.generate_presigned_download_url(
            rec.object_key,
            content_type=rec.content_type or "video/mp4",
            as_attachment=False,
        )
        meta_schema = VideoMetadataSummary(**rec.metadata) if rec.metadata else None
        prefix = rec.object_key.split("/", 1)[0] + "/"
        return {
            "video_id": rec.video_id,
            "filename": rec.filename,
            "download_filename": rec.download_filename,
            "content_type": rec.content_type,
            "size_bytes": rec.size_bytes,
            "storage_prefix": prefix,
            "is_processed": rec.is_processed,
            "source_video_id": rec.source_video_id,
            "effect_applied": rec.effect_applied,
            "metadata": meta_schema,
            "preview_url": preview_url,
            "expires_in_seconds": self.settings.PRESIGNED_URL_EXPIRY_SECONDS,
            "created_at": rec.created_at,
        }

    def get_download_url(self, video_id: str) -> Dict[str, object]:
        rec = self.get_record(video_id)
        url = self.storage.generate_presigned_download_url(
            rec.object_key,
            download_filename=rec.download_filename,
            content_type=rec.content_type or "video/mp4",
            as_attachment=True,
        )
        return {
            "video_id": rec.video_id,
            "download_url": url,
            "filename": rec.download_filename,
            "content_type": rec.content_type or "video/mp4",
            "expires_in_seconds": self.settings.PRESIGNED_URL_EXPIRY_SECONDS,
        }

    def delete_video(self, video_id: str) -> bool:
        rec = self.get_record(video_id)
        try:
            self.storage.delete_object(rec.object_key, purge_all_versions=True)
        except StorageNotFoundError:
            pass
        with self._lock:
            self._records.pop(video_id, None)
        return True
