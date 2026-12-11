import logging
from pathlib import Path
import re
from typing import Any, Dict, List, Optional
import uuid

import boto3
from botocore.config import Config
from botocore.exceptions import BotoCoreError, ClientError

from config.settings import Settings

logger = logging.getLogger("aideo.storage")

ALLOWED_PREFIXES = ("uploads/", "processed/", "thumbnails/", "temporary/")


class StorageConfigurationError(RuntimeError):
    """Raised when Backblaze B2 credentials or configuration are incomplete."""


class StorageValidationError(ValueError):
    """Raised when an object key, size, or content type violates storage policy."""


class StorageNotFoundError(FileNotFoundError):
    """Raised when an object is not found in Backblaze B2."""


class B2StorageService:
    """
    Backblaze B2 S3-compatible object storage service.
    Uses a private bucket with prefix isolation and short-lived presigned URLs.
    """

    def __init__(self, settings: Settings, s3_client: Optional[Any] = None):
        self.settings = settings
        self._client = s3_client

    @property
    def client(self) -> Any:
        if self._client is not None:
            return self._client

        missing = self.settings.missing_b2_fields()
        if missing:
            raise StorageConfigurationError(
                "Backblaze B2 storage is not configured. Missing environment variables: "
                + ", ".join(missing)
            )

        self._client = boto3.client(
            "s3",
            endpoint_url=self.settings.B2_ENDPOINT_URL,
            region_name=self.settings.B2_REGION,
            aws_access_key_id=self.settings.B2_ACCESS_KEY_ID,
            aws_secret_access_key=self.settings.B2_SECRET_ACCESS_KEY,
            config=Config(
                signature_version="s3v4",
                retries={"max_attempts": 3, "mode": "standard"},
            ),
        )
        return self._client

    @property
    def bucket_name(self) -> str:
        if not self.settings.B2_BUCKET_NAME:
            raise StorageConfigurationError("B2_BUCKET_NAME is not configured.")
        return self.settings.B2_BUCKET_NAME

    @staticmethod
    def sanitize_extension(filename: str, fallback: str = ".mp4") -> str:
        ext = Path(filename).suffix.lower()
        if not re.match(r"^\.[a-z0-9]{1,8}$", ext):
            return fallback
        return ext

    @classmethod
    def build_upload_key(cls, video_id: str, filename: str, asset_kind: str = "video") -> str:
        safe_id = re.sub(r"[^a-zA-Z0-9_-]", "", video_id)
        if not safe_id:
            raise StorageValidationError("Invalid identifier for storage object key.")
        if asset_kind == "background_image":
            ext = cls.sanitize_extension(filename, fallback=".png")
            return f"uploads/backgrounds/{safe_id}/background{ext}"
        ext = cls.sanitize_extension(filename, fallback=".mp4")
        return f"uploads/{safe_id}/original{ext}"

    @staticmethod
    def build_processed_key(job_id: str, extension: str = ".mp4") -> str:
        safe_job = re.sub(r"[^a-zA-Z0-9_-]", "", job_id)
        if not safe_job:
            raise StorageValidationError("Invalid job identifier for storage object key.")
        safe_ext = extension if extension.startswith(".") else f".{extension}"
        return f"processed/{safe_job}/output{safe_ext}"

    @staticmethod
    def build_temp_key(job_id: str, name: str) -> str:
        safe_job = re.sub(r"[^a-zA-Z0-9_-]", "", job_id)
        safe_name = re.sub(r"[^a-zA-Z0-9_.-]", "_", name)
        return f"temporary/{safe_job}/{safe_name}"

    @staticmethod
    def validate_object_key(object_key: str, required_prefix: Optional[str] = None) -> str:
        if not object_key or not isinstance(object_key, str):
            raise StorageValidationError("Storage object key is required.")
        normalized = object_key.strip()
        if normalized.startswith("/") or "\\" in normalized or ".." in normalized.split("/"):
            raise StorageValidationError("Invalid storage object key path.")
        if not normalized.startswith(ALLOWED_PREFIXES):
            raise StorageValidationError(
                f"Storage object key must reside within allowed prefixes: {', '.join(ALLOWED_PREFIXES)}"
            )
        if required_prefix and not normalized.startswith(required_prefix):
            raise StorageValidationError(f"Storage object key must start with '{required_prefix}'.")
        return normalized

    def generate_presigned_upload_url(
        self,
        object_key: str,
        content_type: str,
        expires_in: Optional[int] = None,
    ) -> str:
        validated_key = self.validate_object_key(object_key, required_prefix="uploads/")
        expiry = expires_in or self.settings.PRESIGNED_URL_EXPIRY_SECONDS
        try:
            url = self.client.generate_presigned_url(
                ClientMethod="put_object",
                Params={
                    "Bucket": self.bucket_name,
                    "Key": validated_key,
                    "ContentType": content_type,
                },
                ExpiresIn=expiry,
            )
            return str(url)
        except (BotoCoreError, ClientError) as exc:
            logger.error("Failed to generate presigned PUT URL for key=%s: %s", validated_key, exc)
            raise RuntimeError("Could not generate cloud upload URL.") from exc

    def generate_presigned_download_url(
        self,
        object_key: str,
        download_filename: Optional[str] = None,
        content_type: str = "video/mp4",
        as_attachment: bool = False,
        expires_in: Optional[int] = None,
    ) -> str:
        validated_key = self.validate_object_key(object_key)
        expiry = expires_in or self.settings.PRESIGNED_URL_EXPIRY_SECONDS
        params: Dict[str, Any] = {
            "Bucket": self.bucket_name,
            "Key": validated_key,
            "ResponseContentType": content_type,
        }
        if as_attachment and download_filename:
            safe_disp_name = re.sub(r'["\\\r\n]', "_", download_filename)
            params["ResponseContentDisposition"] = f'attachment; filename="{safe_disp_name}"'

        try:
            url = self.client.generate_presigned_url(
                ClientMethod="get_object",
                Params=params,
                ExpiresIn=expiry,
            )
            return str(url)
        except (BotoCoreError, ClientError) as exc:
            logger.error("Failed to generate presigned GET URL for key=%s: %s", validated_key, exc)
            raise RuntimeError("Could not generate cloud download URL.") from exc

    def head_object(self, object_key: str) -> Dict[str, Any]:
        validated_key = self.validate_object_key(object_key)
        try:
            resp = self.client.head_object(Bucket=self.bucket_name, Key=validated_key)
            return {
                "content_length": int(resp.get("ContentLength", 0) or 0),
                "content_type": str(resp.get("ContentType", "") or ""),
                "etag": str(resp.get("ETag", "") or "").strip('"'),
                "version_id": resp.get("VersionId"),
            }
        except ClientError as exc:
            code = str(exc.response.get("Error", {}).get("Code", ""))
            if code in {"404", "NoSuchKey", "NotFound"}:
                raise StorageNotFoundError(f"Uploaded object '{validated_key}' was not found in storage.") from exc
            logger.error("head_object failed for key=%s: %s", validated_key, exc)
            raise RuntimeError("Failed to inspect uploaded object in cloud storage.") from exc
        except BotoCoreError as exc:
            logger.error("head_object network error for key=%s: %s", validated_key, exc)
            raise RuntimeError("Failed to communicate with cloud storage.") from exc

    def download_file(self, object_key: str, destination_path: Path) -> Path:
        validated_key = self.validate_object_key(object_key)
        dest = Path(destination_path)
        dest.parent.mkdir(parents=True, exist_ok=True)
        try:
            self.client.download_file(self.bucket_name, validated_key, str(dest))
            if not dest.exists() or dest.stat().st_size == 0:
                raise RuntimeError("Downloaded file from cloud storage is empty.")
            return dest
        except ClientError as exc:
            code = str(exc.response.get("Error", {}).get("Code", ""))
            if code in {"404", "NoSuchKey", "NotFound"}:
                raise StorageNotFoundError(f"Cloud object '{validated_key}' does not exist.") from exc
            logger.error("download_file failed for key=%s: %s", validated_key, exc)
            raise RuntimeError("Failed to download file from cloud storage.") from exc
        except BotoCoreError as exc:
            logger.error("download_file BotoCoreError for key=%s: %s", validated_key, exc)
            raise RuntimeError("Cloud storage connection error during file download.") from exc

    def upload_file(
        self,
        local_path: Path,
        object_key: str,
        content_type: str = "video/mp4",
    ) -> str:
        validated_key = self.validate_object_key(object_key)
        src = Path(local_path)
        if not src.exists() or not src.is_file() or src.stat().st_size == 0:
            raise FileNotFoundError("Local file to upload is missing or empty.")
        try:
            self.client.upload_file(
                str(src),
                self.bucket_name,
                validated_key,
                ExtraArgs={"ContentType": content_type},
            )
            return validated_key
        except (BotoCoreError, ClientError) as exc:
            logger.error("upload_file failed for key=%s: %s", validated_key, exc)
            raise RuntimeError("Failed to upload output file to cloud storage.") from exc

    def delete_object(self, object_key: str, purge_all_versions: bool = True) -> bool:
        """
        Delete an object from Backblaze B2.
        Note: On versioned B2 buckets, a plain delete_object() creates a hide marker rather
        than removing historical versions. When purge_all_versions=True, we also purge
        all versions/delete-markers matching the exact key if permissions allow.
        """
        validated_key = self.validate_object_key(object_key)
        try:
            if purge_all_versions and hasattr(self.client, "list_object_versions"):
                try:
                    versions_resp = self.client.list_object_versions(
                        Bucket=self.bucket_name,
                        Prefix=validated_key,
                    )
                    to_delete = []
                    for ver in versions_resp.get("Versions", []):
                        if ver.get("Key") == validated_key and ver.get("VersionId"):
                            to_delete.append({"Key": validated_key, "VersionId": ver["VersionId"]})
                    for dm in versions_resp.get("DeleteMarkers", []):
                        if dm.get("Key") == validated_key and dm.get("VersionId"):
                            to_delete.append({"Key": validated_key, "VersionId": dm["VersionId"]})

                    if to_delete:
                        self.client.delete_objects(
                            Bucket=self.bucket_name,
                            Delete={"Objects": to_delete, "Quiet": True},
                        )
                        return True
                except ClientError as ver_exc:
                    logger.warning(
                        "Versioned purge fallback to delete_object for key=%s: %s",
                        validated_key,
                        ver_exc,
                    )

            self.client.delete_object(Bucket=self.bucket_name, Key=validated_key)
            return True
        except (BotoCoreError, ClientError) as exc:
            logger.error("delete_object failed for key=%s: %s", validated_key, exc)
            raise RuntimeError("Failed to delete object from cloud storage.") from exc

    def create_multipart_upload(
        self,
        object_key: str,
        content_type: str = "video/mp4",
    ) -> str:
        """Initiate an S3-compatible multipart upload in Backblaze B2."""
        validated_key = self.validate_object_key(object_key, required_prefix="uploads/")
        try:
            resp = self.client.create_multipart_upload(
                Bucket=self.bucket_name,
                Key=validated_key,
                ContentType=content_type,
            )
            b2_upload_id = str(resp.get("UploadId") or "").strip()
            if not b2_upload_id:
                raise RuntimeError("Backblaze B2 did not return an UploadId.")
            return b2_upload_id
        except (BotoCoreError, ClientError) as exc:
            logger.error("create_multipart_upload failed for key=%s: %s", validated_key, exc)
            raise RuntimeError("Failed to initialize multipart upload in cloud storage.") from exc

    def generate_presigned_part_url(
        self,
        object_key: str,
        b2_upload_id: str,
        part_number: int,
        expires_in: Optional[int] = None,
    ) -> str:
        """Generate a presigned upload_part URL for a specific multipart chunk."""
        validated_key = self.validate_object_key(object_key, required_prefix="uploads/")
        if not b2_upload_id or not b2_upload_id.strip():
            raise StorageValidationError("Multipart upload_id is required.")
        if part_number < 1 or part_number > 10000:
            raise StorageValidationError("Part number must be between 1 and 10000.")
        ttl = expires_in or self.settings.PRESIGNED_URL_EXPIRY_SECONDS
        return self.client.generate_presigned_url(
            "upload_part",
            Params={
                "Bucket": self.bucket_name,
                "Key": validated_key,
                "UploadId": b2_upload_id,
                "PartNumber": int(part_number),
            },
            ExpiresIn=ttl,
        )

    def complete_multipart_upload(
        self,
        object_key: str,
        b2_upload_id: str,
        parts: List[Dict[str, Any]],
    ) -> Dict[str, Any]:
        """Validate part numbers and ETags, then finalize an S3/B2 multipart upload."""
        validated_key = self.validate_object_key(object_key, required_prefix="uploads/")
        if not b2_upload_id or not b2_upload_id.strip():
            raise StorageValidationError("Multipart upload_id is required.")
        if not parts:
            raise StorageValidationError("At least one uploaded part is required to complete multipart upload.")

        seen_parts = set()
        normalized_parts: List[Dict[str, Any]] = []
        for item in parts:
            part_num = int(item.get("part_number", 0))
            etag = str(item.get("etag") or "").strip()
            if part_num < 1 or part_num > 10000:
                raise StorageValidationError(f"Invalid part number: {part_num}")
            if part_num in seen_parts:
                raise StorageValidationError(f"Duplicate part number {part_num} in completion request.")
            if not etag:
                raise StorageValidationError(f"Missing ETag for part {part_num}.")
            seen_parts.add(part_num)
            normalized_parts.append({"PartNumber": part_num, "ETag": etag})

        normalized_parts.sort(key=lambda p: p["PartNumber"])
        try:
            resp = self.client.complete_multipart_upload(
                Bucket=self.bucket_name,
                Key=validated_key,
                UploadId=b2_upload_id,
                MultipartUpload={"Parts": normalized_parts},
            )
            return resp if isinstance(resp, dict) else {}
        except ClientError as exc:
            code = str(exc.response.get("Error", {}).get("Code", ""))
            if code in {"NoSuchUpload", "404", "NotFound"}:
                raise StorageNotFoundError(
                    "Multipart upload session expired or could not be found. Please restart the upload."
                ) from exc
            if code in {"InvalidPart", "InvalidPartOrder", "EntityTooSmall", "InvalidRequest"}:
                raise StorageValidationError(
                    f"Uploaded multipart parts failed storage validation ({code})."
                ) from exc
            logger.error("complete_multipart_upload failed for key=%s: %s", validated_key, exc)
            raise RuntimeError("Failed to finalize multipart upload in cloud storage.") from exc
        except BotoCoreError as exc:
            logger.error("complete_multipart_upload BotoCoreError for key=%s: %s", validated_key, exc)
            raise RuntimeError("Cloud storage connection error while completing upload.") from exc

    def abort_multipart_upload(self, object_key: str, b2_upload_id: str) -> bool:
        """Abort an incomplete or cancelled multipart upload in Backblaze B2."""
        validated_key = self.validate_object_key(object_key, required_prefix="uploads/")
        if not b2_upload_id or not b2_upload_id.strip():
            raise StorageValidationError("Multipart upload_id is required.")
        try:
            self.client.abort_multipart_upload(
                Bucket=self.bucket_name,
                Key=validated_key,
                UploadId=b2_upload_id,
            )
            return True
        except ClientError as exc:
            code = str(exc.response.get("Error", {}).get("Code", ""))
            if code in {"NoSuchUpload", "404", "NotFound"}:
                return False
            logger.error("abort_multipart_upload failed for key=%s: %s", validated_key, exc)
            raise RuntimeError("Failed to abort multipart upload in cloud storage.") from exc
        except BotoCoreError as exc:
            logger.error("abort_multipart_upload BotoCoreError for key=%s: %s", validated_key, exc)
            raise RuntimeError("Cloud storage connection error while aborting upload.") from exc

    def read_object_range(self, object_key: str, byte_start: int = 0, byte_end: int = 4095) -> Optional[bytes]:
        """Fetch a small header byte-range from B2 for container signature inspection."""
        validated_key = self.validate_object_key(object_key)
        if not hasattr(self.client, "get_object"):
            return None
        try:
            resp = self.client.get_object(
                Bucket=self.bucket_name,
                Key=validated_key,
                Range=f"bytes={max(0, byte_start)}-{max(0, byte_end)}",
            )
            body = resp.get("Body") if isinstance(resp, dict) else None
            if body is None or not hasattr(body, "read"):
                return None
            chunk = body.read()
            return chunk if isinstance(chunk, (bytes, bytearray)) else None
        except Exception:
            return None

    @staticmethod
    def new_identifier(prefix: str = "") -> str:
        raw = uuid.uuid4().hex[:16]
        return f"{prefix}_{raw}" if prefix else raw
