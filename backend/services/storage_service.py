import hashlib
import logging
from pathlib import Path
import re
from typing import Any, Dict, List, Optional
import uuid

import boto3
from botocore.config import Config
from botocore.exceptions import BotoCoreError, ClientError

from config.settings import Settings, get_settings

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

    def __init__(self, settings: Optional[Settings] = None, s3_client: Optional[Any] = None):
        self._explicit_settings = settings
        self._injected_s3_client = s3_client
        self._client = s3_client
        self._client_fingerprint: Optional[str] = None

    @property
    def settings(self) -> Settings:
        return self._explicit_settings if self._explicit_settings is not None else get_settings()

    def _compute_fingerprint(self, cfg: Settings) -> str:
        raw = "|".join(
            [
                cfg.B2_ENDPOINT_URL or "",
                cfg.B2_REGION or "",
                cfg.B2_BUCKET_NAME or "",
                cfg.B2_ACCESS_KEY_ID or "",
                cfg.B2_SECRET_ACCESS_KEY or "",
            ]
        )
        return hashlib.sha256(raw.encode("utf-8")).hexdigest()

    @property
    def client(self) -> Any:
        if self._injected_s3_client is not None:
            return self._injected_s3_client

        cfg = self.settings
        missing = cfg.missing_b2_fields()
        if missing:
            self._client = None
            self._client_fingerprint = None
            raise StorageConfigurationError(
                "Backblaze B2 storage is not configured. Missing environment variables: "
                + ", ".join(missing)
            )

        fingerprint = self._compute_fingerprint(cfg)
        if self._client is None or self._client_fingerprint != fingerprint:
            self._client = boto3.client(
                "s3",
                endpoint_url=cfg.B2_ENDPOINT_URL,
                region_name=cfg.B2_REGION,
                aws_access_key_id=cfg.B2_ACCESS_KEY_ID,
                aws_secret_access_key=cfg.B2_SECRET_ACCESS_KEY,
                config=Config(
                    signature_version="s3v4",
                    connect_timeout=4,
                    read_timeout=6,
                    retries={"max_attempts": 2, "mode": "standard"},
                ),
            )
            self._client_fingerprint = fingerprint
        return self._client

    def _inspect_bucket_cors(self, s3: Any, bucket_name: str) -> Dict[str, Any]:
        """
        Inspect Backblaze B2 bucket CORS rules safely so missing browser PUT / ETag
        permissions are surfaced as actionable diagnostics without blocking startup.
        """
        if not hasattr(s3, "get_bucket_cors"):
            return {}
        try:
            resp = s3.get_bucket_cors(Bucket=bucket_name)
            if not isinstance(resp, dict):
                return {}
            rules = resp.get("CORSRules")
            if not isinstance(rules, list) or len(rules) == 0:
                return {
                    "cors_configured": False,
                    "cors_issue": (
                        f"Backblaze B2 bucket '{bucket_name}' has no CORS rules configured. "
                        "Browser direct uploads require B2 CORS allowing 'PUT' and exposing 'ETag'."
                    ),
                }
            has_put = any(
                "PUT" in [str(m).upper() for m in (rule.get("AllowedMethods") or [])]
                for rule in rules
                if isinstance(rule, dict)
            )
            has_etag = any(
                "etag" in [str(h).lower() for h in (rule.get("ExposeHeaders") or [])]
                for rule in rules
                if isinstance(rule, dict)
            )
            if not has_put or not has_etag:
                missing_parts = []
                if not has_put:
                    missing_parts.append("AllowedMethods=['PUT', 'GET', 'HEAD']")
                if not has_etag:
                    missing_parts.append("ExposeHeaders=['ETag']")
                return {
                    "cors_configured": False,
                    "cors_issue": (
                        f"Backblaze B2 bucket '{bucket_name}' CORS rules are missing "
                        + " and ".join(missing_parts)
                        + " needed for browser multipart uploads."
                    ),
                }
            return {"cors_configured": True}
        except ClientError as exc:
            err_code = str((exc.response or {}).get("Error", {}).get("Code", ""))
            if err_code in {"NoSuchCorsConfiguration", "404"}:
                return {
                    "cors_configured": False,
                    "cors_issue": (
                        f"Backblaze B2 bucket '{bucket_name}' has no CORS configuration (NoSuchCorsConfiguration). "
                        "Browser direct/multipart uploads will fail until B2 CORS allows 's3_put' and exposes 'ETag'."
                    ),
                }
            return {"cors_configured": None}
        except Exception:
            return {"cors_configured": None}

    def diagnose_connectivity(
        self,
        live_check: bool = True,
        settings_override: Optional[Settings] = None,
    ) -> Dict[str, Any]:
        """
        Inspect Backblaze B2 configuration and optionally verify authentication
        and bucket accessibility without leaking credentials or presigned URLs.
        """
        cfg = settings_override if settings_override is not None else self.settings
        missing = cfg.missing_b2_fields()
        if missing:
            return {
                "service": "backblaze_b2",
                "status": "not_configured",
                "configured": False,
                "connected": False,
                "available": False,
                "message": "Backblaze B2 storage is not configured. Missing environment variables: "
                + ", ".join(missing),
                "details": {"missing_fields": missing},
            }

        if not live_check:
            return {
                "service": "backblaze_b2",
                "status": "configured",
                "configured": True,
                "connected": False,
                "available": True,
                "message": "Backblaze B2 environment variables are configured (live connectivity not probed).",
                "details": {"bucket": cfg.B2_BUCKET_NAME, "region": cfg.B2_REGION},
            }

        try:
            s3 = self.client
            s3.head_bucket(Bucket=cfg.B2_BUCKET_NAME)
            details: Dict[str, Any] = {"bucket": cfg.B2_BUCKET_NAME, "region": cfg.B2_REGION}
            cors_info = self._inspect_bucket_cors(s3, cfg.B2_BUCKET_NAME)
            details.update(cors_info)
            return {
                "service": "backblaze_b2",
                "status": "connected",
                "configured": True,
                "connected": True,
                "available": True,
                "message": "Backblaze B2 credentials authenticated and bucket is accessible.",
                "details": details,
            }
        except StorageConfigurationError as exc:
            return {
                "service": "backblaze_b2",
                "status": "not_configured",
                "configured": False,
                "connected": False,
                "available": False,
                "message": str(exc),
                "details": {"missing_fields": cfg.missing_b2_fields()},
            }
        except ClientError as exc:
            err_info = exc.response.get("Error", {}) if isinstance(exc.response, dict) else {}
            code = str(err_info.get("Code", "ClientError"))
            msg_lower = str(err_info.get("Message", "")).lower()
            failed_op = "HeadBucket"

            # S3 HeadBucket omits descriptive XML error codes on 403/404; probe list_objects_v2(MaxKeys=1)
            if code in {"403", "404", "Forbidden", "AccessDenied"} and hasattr(self.client, "list_objects_v2"):
                try:
                    self.client.list_objects_v2(Bucket=cfg.B2_BUCKET_NAME, MaxKeys=1)
                except ClientError as probe_exc:
                    p_info = (
                        probe_exc.response.get("Error", {})
                        if isinstance(probe_exc.response, dict)
                        else {}
                    )
                    probe_code = str(p_info.get("Code", ""))
                    if probe_code:
                        code = probe_code
                        msg_lower = str(p_info.get("Message", "")).lower()
                        failed_op = "ListObjectsV2"
                except Exception:
                    pass

            if code in {"InvalidAccessKeyId", "SignatureDoesNotMatch", "ExpiredToken", "AuthFailure"} or (
                "malformed access key" in msg_lower or "signature" in msg_lower
            ):
                key_len = len(cfg.B2_ACCESS_KEY_ID or "")
                hint = (
                    " Note: B2_ACCESS_KEY_ID is 24 characters (the length of a B2 Bucket ID); Backblaze Application Key 'keyID' values are 12 characters (Master) or 25 characters starting with '004'/'005' (Scoped)."
                    if code == "InvalidAccessKeyId" and key_len == 24
                    else ""
                )
                return {
                    "service": "backblaze_b2",
                    "status": "authentication_failed",
                    "configured": True,
                    "connected": False,
                    "available": False,
                    "message": (
                        "Backblaze B2 credentials were detected, but authentication failed "
                        f"on {failed_op} ({code}). Verify B2_ACCESS_KEY_ID and B2_SECRET_ACCESS_KEY.{hint}"
                    ),
                    "details": {
                        "error_code": code,
                        "operation": failed_op,
                        "bucket": cfg.B2_BUCKET_NAME,
                        "region": cfg.B2_REGION,
                    },
                }

            if code in {"NoSuchBucket", "404", "NotFound", "AccessDenied", "403", "Forbidden"}:
                return {
                    "service": "backblaze_b2",
                    "status": "bucket_inaccessible",
                    "configured": True,
                    "connected": False,
                    "available": False,
                    "message": (
                        f"Backblaze B2 bucket check failed on {failed_op} ({code}). "
                        "Verify B2_BUCKET_NAME, endpoint region, and application key bucket permissions."
                    ),
                    "details": {
                        "error_code": code,
                        "operation": failed_op,
                        "bucket": cfg.B2_BUCKET_NAME,
                        "region": cfg.B2_REGION,
                    },
                }

            return {
                "service": "backblaze_b2",
                "status": "unavailable",
                "configured": True,
                "connected": False,
                "available": False,
                "message": f"Backblaze B2 bucket check failed ({code}).",
                "details": {"error_code": code},
            }
        except BotoCoreError as exc:
            return {
                "service": "backblaze_b2",
                "status": "unavailable",
                "configured": True,
                "connected": False,
                "available": False,
                "message": f"Backblaze B2 network/client error ({type(exc).__name__}). Verify B2_ENDPOINT_URL.",
                "details": {"error_type": type(exc).__name__},
            }
        except Exception as exc:
            return {
                "service": "backblaze_b2",
                "status": "unavailable",
                "configured": True,
                "connected": False,
                "available": False,
                "message": f"Backblaze B2 connectivity check failed ({type(exc).__name__}).",
                "details": {"error_type": type(exc).__name__},
            }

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
            logger.info("Initialized B2 multipart upload key=%s upload_id=%s", validated_key, b2_upload_id[:16])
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
        logger.info("Presigned B2 upload_part key=%s part=%s ttl=%ss", validated_key, part_number, ttl)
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
        expected_part_numbers = list(range(1, len(normalized_parts) + 1))
        actual_part_numbers = [p["PartNumber"] for p in normalized_parts]
        if actual_part_numbers != expected_part_numbers:
            raise StorageValidationError(
                f"Multipart upload parts must be contiguous from 1 to {len(normalized_parts)}."
            )
        try:
            resp = self.client.complete_multipart_upload(
                Bucket=self.bucket_name,
                Key=validated_key,
                UploadId=b2_upload_id,
                MultipartUpload={"Parts": normalized_parts},
            )
            logger.info(
                "Completed B2 multipart upload key=%s parts=%s",
                validated_key,
                len(normalized_parts),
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
            logger.warning("Aborted B2 multipart upload key=%s upload_id=%s", validated_key, b2_upload_id[:16])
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
