import logging
from pathlib import Path
import re
from typing import Any, Dict, Optional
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

    @staticmethod
    def new_identifier(prefix: str = "") -> str:
        raw = uuid.uuid4().hex[:16]
        return f"{prefix}_{raw}" if prefix else raw
