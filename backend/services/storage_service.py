from datetime import datetime, timezone
import hashlib
import json
import logging
from pathlib import Path
import re
from threading import Lock
import time
from typing import Any, Dict, List, Optional, Tuple
import uuid

import boto3
from boto3.s3.transfer import TransferConfig
from botocore.config import Config
from botocore.exceptions import (
    BotoCoreError,
    ClientError,
    ConnectTimeoutError,
    EndpointConnectionError,
    ReadTimeoutError,
)

from config.settings import Settings, get_settings

logger = logging.getLogger("aideo.storage")

ALLOWED_PREFIXES = ("uploads/", "processed/", "thumbnails/", "temporary/")


class StorageConfigurationError(RuntimeError):
    """Raised when Backblaze B2 credentials or configuration are incomplete."""


class StorageValidationError(ValueError):
    """Raised when an object key, size, or content type violates storage policy."""


class StorageNotFoundError(FileNotFoundError):
    """Raised when an object is not found in Backblaze B2."""


class StorageAuthenticationError(RuntimeError):
    """Raised when Backblaze B2 rejects credentials or request signatures."""


class StoragePermissionError(RuntimeError):
    """Raised when Backblaze B2 or local OS denies permission for a storage operation."""


class StorageBucketNotFoundError(RuntimeError):
    """Raised when the configured Backblaze B2 bucket does not exist."""


class StorageTimeoutError(RuntimeError):
    """Raised when a Backblaze B2 upload or transfer operation times out."""


class StorageMultipartError(RuntimeError):
    """Raised when a Backblaze B2 multipart upload fails."""


class StorageUploadVerificationError(RuntimeError):
    """Raised when post-upload storage verification detects a missing or mismatched object."""


class StorageUnavailableError(RuntimeError):
    """Raised when Backblaze B2 is temporarily unreachable or unavailable."""


class StorageRangeError(ValueError):
    """Raised when an HTTP byte Range request is invalid or unsatisfiable."""


class B2StorageService:
    """
    Backblaze B2 S3-compatible object storage service.
    Uses a private bucket with prefix isolation and short-lived presigned URLs.
    """

    def __init__(
        self,
        settings: Optional[Settings] = None,
        s3_client: Optional[Any] = None,
        upload_retry_backoff_seconds: float = 1.5,
    ):
        self._explicit_settings = settings
        self._injected_s3_client = s3_client
        self._client = s3_client
        self._transfer_client = s3_client
        self._client_fingerprint: Optional[str] = None
        self._client_lock = Lock()
        self._upload_retry_backoff_seconds = max(0.0, float(upload_retry_backoff_seconds))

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

    def _ensure_clients(self) -> Tuple[Any, Any]:
        if self._injected_s3_client is not None:
            return self._injected_s3_client, self._injected_s3_client

        cfg = self.settings
        missing = cfg.missing_b2_fields()
        if missing:
            with self._client_lock:
                self._client = None
                self._transfer_client = None
                self._client_fingerprint = None
            raise StorageConfigurationError(
                "Backblaze B2 storage is not configured. Missing environment variables: "
                + ", ".join(missing)
            )

        fingerprint = self._compute_fingerprint(cfg)
        with self._client_lock:
            if (
                self._client is None
                or self._transfer_client is None
                or self._client_fingerprint != fingerprint
            ):
                # Fast-fail client for health probes, metadata checks, and presigned URLs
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
                # Dedicated transfer client with longer socket timeouts for multi-MB uploads/downloads
                self._transfer_client = boto3.client(
                    "s3",
                    endpoint_url=cfg.B2_ENDPOINT_URL,
                    region_name=cfg.B2_REGION,
                    aws_access_key_id=cfg.B2_ACCESS_KEY_ID,
                    aws_secret_access_key=cfg.B2_SECRET_ACCESS_KEY,
                    config=Config(
                        signature_version="s3v4",
                        connect_timeout=15,
                        read_timeout=120,
                        retries={"max_attempts": 4, "mode": "standard"},
                        max_pool_connections=16,
                    ),
                )
                self._client_fingerprint = fingerprint
            return self._client, self._transfer_client

    @property
    def client(self) -> Any:
        api_client, _ = self._ensure_clients()
        return api_client

    @property
    def transfer_client(self) -> Any:
        _, transfer = self._ensure_clients()
        return transfer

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

    def _build_transfer_config(self) -> TransferConfig:
        """Build bounded-concurrency multipart TransferConfig aligned with B2 settings."""
        threshold = max(5 * 1024 * 1024, int(self.settings.multipart_threshold_bytes))
        chunk_size = max(
            5 * 1024 * 1024,
            min(64 * 1024 * 1024, int(self.settings.multipart_part_size_bytes)),
        )
        return TransferConfig(
            multipart_threshold=threshold,
            multipart_chunksize=chunk_size,
            max_concurrency=4,
            use_threads=True,
        )

    @staticmethod
    def validate_local_file_for_upload(local_path: Path) -> int:
        """
        Verify a local file exists, is a regular non-empty file, and can be opened
        for reading (ensuring writer handles are closed and accessible) before upload.
        """
        src = Path(local_path)
        if not src.exists():
            raise FileNotFoundError(f"Processed output file was not found: '{src.name}'.")
        if not src.is_file():
            raise StorageValidationError(f"Output path is not a regular file: '{src.name}'.")
        try:
            file_size = int(src.stat().st_size)
        except PermissionError as exc:
            raise StoragePermissionError(
                f"Permission denied while inspecting output file '{src.name}'."
            ) from exc
        if file_size <= 0:
            raise StorageValidationError(f"Processed output file '{src.name}' is empty (0 bytes).")
        try:
            with open(src, "rb") as fh:
                fh.read(1)
        except PermissionError as exc:
            raise StoragePermissionError(
                f"Output file '{src.name}' is locked or lacks read permission."
            ) from exc
        except OSError as exc:
            raise RuntimeError(f"Unable to read processed output file '{src.name}': {exc}") from exc
        return file_size

    @staticmethod
    def _classify_upload_exception(exc: Exception, operation: str) -> Tuple[Exception, bool]:
        """Map low-level boto3/OS failures to specific storage exceptions and retryability."""
        if isinstance(exc, (StorageAuthenticationError, StoragePermissionError, StorageBucketNotFoundError)):
            return exc, False
        if isinstance(exc, (StorageTimeoutError, StorageUnavailableError, StorageMultipartError, StorageUploadVerificationError)):
            return exc, True
        if isinstance(exc, (FileNotFoundError, StorageValidationError, StorageConfigurationError)):
            return exc, False
        if isinstance(exc, PermissionError):
            return StoragePermissionError("Permission denied while accessing output file."), False

        if isinstance(exc, ClientError):
            err = exc.response.get("Error", {}) if isinstance(exc.response, dict) else {}
            code = str(err.get("Code", "") or "")
            http_status = (
                exc.response.get("ResponseMetadata", {}).get("HTTPStatusCode")
                if isinstance(exc.response, dict)
                else None
            )
            if code in {
                "InvalidAccessKeyId",
                "SignatureDoesNotMatch",
                "ExpiredToken",
                "UnauthorizedAccess",
                "AuthorizationHeaderMalformed",
            } or http_status == 401:
                return (
                    StorageAuthenticationError(
                        "Backblaze B2 authentication failed during output upload. "
                        "Verify B2_ACCESS_KEY_ID and B2_SECRET_ACCESS_KEY."
                    ),
                    False,
                )
            if code in {"AccessDenied", "Forbidden", "AccountProblem", "403"} or http_status == 403:
                return (
                    StoragePermissionError(
                        "Backblaze B2 denied access while uploading the output video. "
                        "Verify application key writeFiles permissions."
                    ),
                    False,
                )
            if code in {"NoSuchBucket"}:
                return (
                    StorageBucketNotFoundError(
                        "Configured Backblaze B2 bucket was not found. Verify B2_BUCKET_NAME."
                    ),
                    False,
                )
            if code in {"InvalidPart", "InvalidPartOrder", "EntityTooSmall", "NoSuchUpload", "MalformedXML"}:
                return (
                    StorageMultipartError(
                        f"Backblaze B2 multipart upload failed during {operation} ({code})."
                    ),
                    True,
                )
            if code in {"RequestTimeout", "408"} or http_status == 408:
                return (
                    StorageTimeoutError("Cloud storage upload request timed out. Please retry."),
                    True,
                )
            if code in {"SlowDown", "ServiceUnavailable", "InternalError", "500", "502", "503", "504"} or (
                isinstance(http_status, int) and http_status >= 500
            ):
                return (
                    StorageUnavailableError(
                        f"Backblaze B2 storage service is temporarily unavailable ({code or http_status})."
                    ),
                    True,
                )
            return (
                RuntimeError(
                    f"Cloud storage rejected output upload during {operation} ({code or 'ClientError'})."
                ),
                False,
            )

        if isinstance(exc, (ReadTimeoutError, ConnectTimeoutError, TimeoutError)):
            return (
                StorageTimeoutError(
                    "Timed out while uploading output video to Backblaze B2. "
                    "You can safely retry the cloud upload."
                ),
                True,
            )

        if isinstance(exc, (EndpointConnectionError, ConnectionError)):
            return (
                StorageUnavailableError(
                    "Could not reach Backblaze B2 cloud storage during output upload."
                ),
                True,
            )

        if isinstance(exc, BotoCoreError):
            return (
                StorageUnavailableError(
                    f"Cloud storage transfer failed during {operation} ({type(exc).__name__})."
                ),
                True,
            )

        return RuntimeError(f"Failed to upload output file to cloud storage ({type(exc).__name__})."), False

    def _abort_incomplete_multipart_uploads_for_key(self, validated_key: str) -> None:
        """Best-effort cleanup of incomplete multipart uploads left on B2 for a specific key."""
        client = self.transfer_client
        if not hasattr(client, "list_multipart_uploads") or not hasattr(client, "abort_multipart_upload"):
            return
        try:
            resp = client.list_multipart_uploads(Bucket=self.bucket_name, Prefix=validated_key)
            if not isinstance(resp, dict):
                return
            for upload in resp.get("Uploads") or []:
                if not isinstance(upload, dict):
                    continue
                if upload.get("Key") == validated_key and upload.get("UploadId"):
                    try:
                        client.abort_multipart_upload(
                            Bucket=self.bucket_name,
                            Key=validated_key,
                            UploadId=upload["UploadId"],
                        )
                        logger.warning(
                            "Aborted incomplete B2 multipart upload key=%s upload_id=%s",
                            validated_key,
                            str(upload["UploadId"])[:16],
                        )
                    except Exception as abort_exc:
                        logger.warning(
                            "Failed to abort incomplete multipart upload key=%s: %s",
                            validated_key,
                            type(abort_exc).__name__,
                        )
        except Exception:
            # Never mask the primary upload failure during best-effort cleanup
            pass

    def download_file(self, object_key: str, destination_path: Path) -> Path:
        validated_key = self.validate_object_key(object_key)
        dest = Path(destination_path)
        dest.parent.mkdir(parents=True, exist_ok=True)
        try:
            self.transfer_client.download_file(self.bucket_name, validated_key, str(dest))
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

    def open_object_stream(
        self,
        object_key: str,
        *,
        byte_range: Optional[str] = None,
    ) -> Dict[str, Any]:
        """
        Open a streaming S3/B2 object reader without buffering the full object in memory.
        Supports optional S3 byte-range fetches (e.g. 'bytes=0-1048575').
        """
        validated_key = self.validate_object_key(object_key)
        params: Dict[str, Any] = {
            "Bucket": self.bucket_name,
            "Key": validated_key,
        }
        if byte_range:
            params["Range"] = byte_range

        try:
            resp = self.transfer_client.get_object(**params)
            body = resp.get("Body") if isinstance(resp, dict) else None
            if body is None:
                raise StorageNotFoundError(
                    f"Cloud object '{validated_key}' stream body was unavailable."
                )
            return resp
        except ClientError as exc:
            err_info = exc.response.get("Error", {}) if isinstance(exc.response, dict) else {}
            code = str(err_info.get("Code", ""))
            http_status = (
                exc.response.get("ResponseMetadata", {}).get("HTTPStatusCode")
                if isinstance(exc.response, dict)
                else None
            )
            if code in {"404", "NoSuchKey", "NotFound"} or http_status == 404:
                raise StorageNotFoundError(
                    f"Uploaded object '{validated_key}' was not found in storage."
                ) from exc
            if code in {"416", "InvalidRange"} or http_status == 416:
                raise StorageRangeError("Requested byte range is outside object bounds.") from exc
            if code in {"AccessDenied", "Forbidden", "403"} or http_status == 403:
                raise StoragePermissionError(
                    "Cloud storage denied permission while streaming the requested video."
                ) from exc
            logger.error("open_object_stream failed for key=%s: %s", validated_key, exc)
            raise RuntimeError("Failed to stream object from cloud storage.") from exc
        except BotoCoreError as exc:
            logger.error("open_object_stream BotoCoreError for key=%s: %s", validated_key, exc)
            raise StorageUnavailableError(
                "Cloud storage connection interrupted while streaming video."
            ) from exc

    @staticmethod
    def iter_object_chunks(body: Any, chunk_size: int = 65536):
        """Yield fixed-size byte chunks from an S3 StreamingBody and guarantee closure."""
        try:
            if hasattr(body, "iter_chunks"):
                for chunk in body.iter_chunks(chunk_size=chunk_size):
                    if chunk:
                        yield chunk
            else:
                while True:
                    chunk = body.read(chunk_size)
                    if not chunk:
                        break
                    yield chunk
        finally:
            try:
                if hasattr(body, "close"):
                    body.close()
            except Exception:
                pass

    def upload_file_verified(
        self,
        local_path: Path,
        object_key: str,
        content_type: str = "video/mp4",
        *,
        job_id: Optional[str] = None,
        input_key: Optional[str] = None,
        max_attempts: int = 3,
        verify_upload: bool = True,
    ) -> Dict[str, Any]:
        """
        Validate a processed local file, upload it to Backblaze B2 with bounded retries
        and multipart transfer tuning, and verify object existence and size in B2.
        """
        validated_key = self.validate_object_key(object_key)
        src = Path(local_path)
        file_size = self.validate_local_file_for_upload(src)
        attempts = max(1, int(max_attempts))

        started_dt = datetime.now(timezone.utc)
        t0 = time.monotonic()
        logger.info(
            "Starting B2 upload operation=upload_file job_id=%s input_key=%s output_key=%s "
            "local_path=%s size_bytes=%s content_type=%s started_at=%s",
            job_id or "-",
            input_key or "-",
            validated_key,
            str(src),
            file_size,
            content_type,
            started_dt.isoformat(),
        )

        last_exc: Optional[Exception] = None
        for attempt in range(1, attempts + 1):
            current_op = "upload_file"
            try:
                client = self.transfer_client
                upload_kwargs: Dict[str, Any] = {
                    "ExtraArgs": {"ContentType": content_type},
                }
                if self._injected_s3_client is None:
                    upload_kwargs["Config"] = self._build_transfer_config()

                try:
                    client.upload_file(
                        str(src),
                        self.bucket_name,
                        validated_key,
                        **upload_kwargs,
                    )
                except TypeError:
                    # Fallback for custom/mocked S3 clients without Config parameter
                    upload_kwargs.pop("Config", None)
                    client.upload_file(
                        str(src),
                        self.bucket_name,
                        validated_key,
                        **upload_kwargs,
                    )

                verified_meta: Dict[str, Any] = {
                    "content_length": file_size,
                    "content_type": content_type,
                    "etag": "",
                    "version_id": None,
                }
                if verify_upload:
                    current_op = "head_object_verify"
                    try:
                        verified_meta = self.head_object(validated_key)
                    except StorageNotFoundError as exc:
                        raise StorageUploadVerificationError(
                            f"Uploaded output object '{validated_key}' was not found during B2 verification."
                        ) from exc
                    except RuntimeError as exc:
                        raise StorageUploadVerificationError(
                            f"Could not verify uploaded output object '{validated_key}' in cloud storage."
                        ) from exc

                    stored_size = int(verified_meta.get("content_length", 0) or 0)
                    if stored_size != file_size:
                        raise StorageUploadVerificationError(
                            f"Uploaded object size mismatch for '{validated_key}': "
                            f"expected {file_size} bytes, stored {stored_size} bytes."
                        )

                completed_dt = datetime.now(timezone.utc)
                duration_s = round(time.monotonic() - t0, 3)
                logger.info(
                    "Completed B2 upload operation=upload_file job_id=%s input_key=%s output_key=%s "
                    "local_path=%s size_bytes=%s verified_size=%s etag=%s completed_at=%s duration_s=%.3f",
                    job_id or "-",
                    input_key or "-",
                    validated_key,
                    str(src),
                    file_size,
                    verified_meta.get("content_length", file_size),
                    verified_meta.get("etag") or "-",
                    completed_dt.isoformat(),
                    duration_s,
                )
                return {
                    "object_key": validated_key,
                    "size_bytes": int(verified_meta.get("content_length", file_size) or file_size),
                    "content_type": verified_meta.get("content_type") or content_type,
                    "etag": verified_meta.get("etag") or "",
                    "version_id": verified_meta.get("version_id"),
                    "duration_seconds": duration_s,
                }

            except Exception as exc:
                classified, retryable = self._classify_upload_exception(exc, current_op)
                last_exc = classified
                duration_s = round(time.monotonic() - t0, 3)
                sanitized_msg = str(classified)
                logger.error(
                    "B2 upload attempt %s/%s failed operation=%s job_id=%s input_key=%s output_key=%s "
                    "local_path=%s size_bytes=%s duration_s=%.3f exc_class=%s retryable=%s error=%s",
                    attempt,
                    attempts,
                    current_op,
                    job_id or "-",
                    input_key or "-",
                    validated_key,
                    str(src),
                    file_size,
                    duration_s,
                    type(exc).__name__,
                    retryable,
                    sanitized_msg,
                )
                self._abort_incomplete_multipart_uploads_for_key(validated_key)
                if not retryable or attempt >= attempts:
                    raise classified from exc

                delay = self._upload_retry_backoff_seconds * (2 ** (attempt - 1))
                if delay > 0:
                    time.sleep(delay)

        assert last_exc is not None
        raise last_exc

    def upload_file(
        self,
        local_path: Path,
        object_key: str,
        content_type: str = "video/mp4",
        *,
        job_id: Optional[str] = None,
        input_key: Optional[str] = None,
        max_attempts: int = 3,
        verify_upload: bool = True,
    ) -> str:
        result = self.upload_file_verified(
            local_path=local_path,
            object_key=object_key,
            content_type=content_type,
            job_id=job_id,
            input_key=input_key,
            max_attempts=max_attempts,
            verify_upload=verify_upload,
        )
        return str(result["object_key"])

    def delete_object(self, object_key: str, purge_all_versions: bool = True) -> bool:
        """
        Delete an object from Backblaze B2.
        Note: On versioned B2 buckets, a plain delete_object() creates a hide marker rather
        than removing historical versions. When purge_all_versions=True, we also purge
        all versions/delete-markers matching the exact key if permissions allow.
        Returns True if deleted, False if already missing in storage.
        """
        validated_key = self.validate_object_key(object_key)
        try:
            if purge_all_versions and hasattr(self.client, "list_object_versions"):
                try:
                    to_delete: List[Dict[str, str]] = []
                    list_kwargs: Dict[str, Any] = {
                        "Bucket": self.bucket_name,
                        "Prefix": validated_key,
                    }
                    while True:
                        versions_resp = self.client.list_object_versions(**list_kwargs)
                        for ver in versions_resp.get("Versions", []):
                            if ver.get("Key") == validated_key and ver.get("VersionId"):
                                to_delete.append({"Key": validated_key, "VersionId": ver["VersionId"]})
                        for dm in versions_resp.get("DeleteMarkers", []):
                            if dm.get("Key") == validated_key and dm.get("VersionId"):
                                to_delete.append({"Key": validated_key, "VersionId": dm["VersionId"]})

                        if not versions_resp.get("IsTruncated"):
                            break
                        next_key = versions_resp.get("NextKeyMarker")
                        next_ver = versions_resp.get("NextVersionIdMarker")
                        if not next_key or not str(next_key).startswith(validated_key):
                            break
                        list_kwargs["KeyMarker"] = next_key
                        if next_ver:
                            list_kwargs["VersionIdMarker"] = next_ver

                    if to_delete:
                        for i in range(0, len(to_delete), 1000):
                            batch = to_delete[i : i + 1000]
                            del_resp = self.client.delete_objects(
                                Bucket=self.bucket_name,
                                Delete={"Objects": batch, "Quiet": True},
                            )
                            errors = del_resp.get("Errors") or [] if isinstance(del_resp, dict) else []
                            if errors:
                                first_err = errors[0]
                                err_code = str(first_err.get("Code", ""))
                                msg = (
                                    f"Failed to purge version '{first_err.get('VersionId', '-')}' "
                                    f"for key '{validated_key}': {first_err.get('Message') or err_code}"
                                )
                                if err_code in {"AccessDenied", "403", "Forbidden"}:
                                    raise StoragePermissionError(msg)
                                raise RuntimeError(msg)
                        return True
                    return False
                except ClientError as ver_exc:
                    code = str(ver_exc.response.get("Error", {}).get("Code", ""))
                    if code in {"404", "NoSuchKey", "NotFound"}:
                        return False
                    logger.warning(
                        "Versioned purge fallback to delete_object for key=%s: %s",
                        validated_key,
                        ver_exc,
                    )

            self.client.delete_object(Bucket=self.bucket_name, Key=validated_key)
            return True
        except ClientError as exc:
            code = str(exc.response.get("Error", {}).get("Code", ""))
            if code in {"404", "NoSuchKey", "NotFound"}:
                logger.info("Object already absent during B2 delete key=%s", validated_key)
                return False
            if code in {"AccessDenied", "403", "Forbidden"}:
                logger.error("delete_object permission denied for key=%s: %s", validated_key, exc)
                raise StoragePermissionError(
                    f"Permission denied while deleting object '{validated_key}' from cloud storage."
                ) from exc
            logger.error("delete_object failed for key=%s: %s", validated_key, exc)
            raise RuntimeError(f"Failed to delete object '{validated_key}' from cloud storage.") from exc
        except BotoCoreError as exc:
            logger.error("delete_object network failed for key=%s: %s", validated_key, exc)
            raise RuntimeError(f"Failed to delete object '{validated_key}' from cloud storage.") from exc

    def delete_objects_batch(
        self,
        object_keys: List[str],
        purge_all_versions: bool = True,
    ) -> Dict[str, Any]:
        """
        Safely delete a deduplicated list of validated object keys from B2.
        Reports deleted keys, already-absent keys, and per-key failures without masking partial errors.
        """
        unique_keys: List[str] = []
        seen: set[str] = set()
        for raw_key in object_keys:
            if not raw_key or raw_key in seen:
                continue
            seen.add(raw_key)
            unique_keys.append(raw_key)

        deleted_keys: List[str] = []
        not_found_keys: List[str] = []
        failed: List[Dict[str, str]] = []

        for key in unique_keys:
            try:
                existed = self.delete_object(key, purge_all_versions=purge_all_versions)
                if existed:
                    deleted_keys.append(key)
                else:
                    not_found_keys.append(key)
            except Exception as exc:
                logger.error("Batch workspace deletion failed for key=%s: %s", key, exc)
                failed.append({"object_key": key, "error": str(exc)})

        return {
            "deleted_keys": deleted_keys,
            "not_found_keys": not_found_keys,
            "failed": failed,
        }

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

    def list_multipart_uploads_by_prefix(self, prefix: str = "uploads/") -> List[Dict[str, str]]:
        """List all outstanding multipart upload sessions under a validated prefix (paginated)."""
        validated_prefix = self.validate_object_key(prefix)
        if not hasattr(self.client, "list_multipart_uploads"):
            return []
        uploads: List[Dict[str, str]] = []
        kwargs: Dict[str, Any] = {"Bucket": self.bucket_name, "Prefix": validated_prefix}
        while True:
            resp = self.client.list_multipart_uploads(**kwargs)
            if not isinstance(resp, dict):
                break
            for item in resp.get("Uploads") or []:
                key = str(item.get("Key") or "")
                uid = str(item.get("UploadId") or "")
                if key.startswith(validated_prefix) and uid:
                    uploads.append({"key": key, "upload_id": uid})
            if not resp.get("IsTruncated"):
                break
            next_key = resp.get("NextKeyMarker")
            next_uid = resp.get("NextUploadIdMarker")
            if not next_key or not str(next_key).startswith(validated_prefix):
                break
            kwargs["KeyMarker"] = next_key
            if next_uid:
                kwargs["UploadIdMarker"] = next_uid
        return uploads

    def list_object_keys_by_prefix(self, prefix: str) -> List[str]:
        """List object keys under a validated prefix using paginated list_objects_v2."""
        validated_prefix = self.validate_object_key(prefix)
        if not hasattr(self.client, "list_objects_v2"):
            return []
        keys: List[str] = []
        kwargs: Dict[str, Any] = {"Bucket": self.bucket_name, "Prefix": validated_prefix, "MaxKeys": 1000}
        while True:
            resp = self.client.list_objects_v2(**kwargs)
            if not isinstance(resp, dict):
                break
            for obj in resp.get("Contents") or []:
                key = str(obj.get("Key") or "")
                if key.startswith(validated_prefix):
                    keys.append(key)
            if not resp.get("IsTruncated"):
                break
            token = resp.get("NextContinuationToken")
            if not token:
                break
            kwargs["ContinuationToken"] = token
        return keys

    def purge_prefixes_completely(
        self,
        prefixes: Tuple[str, ...] = ALLOWED_PREFIXES,
    ) -> Dict[str, Any]:
        """
        Thoroughly purge all Backblaze B2 objects, historical versions, delete markers,
        and incomplete multipart uploads across application-owned prefixes without touching
        unrelated bucket prefixes or deleting the bucket itself.
        """
        validated_prefixes: List[str] = []
        for raw_prefix in prefixes:
            if raw_prefix not in ALLOWED_PREFIXES:
                raise StorageValidationError(
                    f"Workspace reset only permits application prefixes: {', '.join(ALLOWED_PREFIXES)}"
                )
            validated_prefixes.append(raw_prefix)

        deleted_keys_set: set[str] = set()
        failed: List[Dict[str, str]] = []
        aborted_multipart_count = 0
        failed_multipart: List[Dict[str, str]] = []

        # 1. Abort outstanding multipart uploads so orphaned parts cannot remain billed or completed
        for prefix in validated_prefixes:
            if not prefix.startswith("uploads/"):
                continue
            try:
                open_uploads = self.list_multipart_uploads_by_prefix(prefix)
            except Exception as exc:
                logger.error("Failed listing multipart uploads for prefix=%s: %s", prefix, exc)
                failed_multipart.append({"object_key": prefix, "upload_id": "*", "error": str(exc)})
                open_uploads = []

            for mpu in open_uploads:
                try:
                    if self.abort_multipart_upload(mpu["key"], mpu["upload_id"]):
                        aborted_multipart_count += 1
                except Exception as exc:
                    failed_multipart.append(
                        {"object_key": mpu["key"], "upload_id": mpu["upload_id"], "error": str(exc)}
                    )

        # 2. Delete all object versions, delete markers, and unversioned listings under allowed prefixes
        has_version_api = hasattr(self.client, "list_object_versions") and hasattr(self.client, "delete_objects")
        for prefix in validated_prefixes:
            handled_via_versions = False
            if has_version_api:
                try:
                    version_items: List[Dict[str, str]] = []
                    keys_seen_in_prefix: set[str] = set()
                    kwargs: Dict[str, Any] = {"Bucket": self.bucket_name, "Prefix": prefix}
                    while True:
                        resp = self.client.list_object_versions(**kwargs)
                        if not isinstance(resp, dict):
                            break
                        for ver in resp.get("Versions") or []:
                            k = str(ver.get("Key") or "")
                            vid = str(ver.get("VersionId") or "")
                            if k.startswith(prefix) and vid:
                                version_items.append({"Key": k, "VersionId": vid})
                                keys_seen_in_prefix.add(k)
                        for dm in resp.get("DeleteMarkers") or []:
                            k = str(dm.get("Key") or "")
                            vid = str(dm.get("VersionId") or "")
                            if k.startswith(prefix) and vid:
                                version_items.append({"Key": k, "VersionId": vid})
                                keys_seen_in_prefix.add(k)
                        if not resp.get("IsTruncated"):
                            break
                        next_key = resp.get("NextKeyMarker")
                        next_ver = resp.get("NextVersionIdMarker")
                        if not next_key or not str(next_key).startswith(prefix):
                            break
                        kwargs["KeyMarker"] = next_key
                        if next_ver:
                            kwargs["VersionIdMarker"] = next_ver

                    handled_via_versions = True
                    keys_with_errors: set[str] = set()
                    for i in range(0, len(version_items), 1000):
                        batch = version_items[i : i + 1000]
                        del_resp = self.client.delete_objects(
                            Bucket=self.bucket_name,
                            Delete={"Objects": batch, "Quiet": True},
                        )
                        errors = del_resp.get("Errors") or [] if isinstance(del_resp, dict) else []
                        for err in errors:
                            ekey = str(err.get("Key") or prefix)
                            emsg = str(err.get("Message") or err.get("Code") or "Delete failed")
                            keys_with_errors.add(ekey)
                            failed.append({"object_key": ekey, "error": emsg})
                    deleted_keys_set.update(keys_seen_in_prefix - keys_with_errors)
                except ClientError as exc:
                    code = str((exc.response or {}).get("Error", {}).get("Code", ""))
                    if code in {"AccessDenied", "403", "Forbidden"}:
                        failed.append({"object_key": prefix, "error": f"Permission denied ({code})"})
                        handled_via_versions = True
                    else:
                        logger.warning(
                            "Versioned listing failed for prefix=%s (%s); falling back to list_objects_v2",
                            prefix,
                            exc,
                        )
                except Exception as exc:
                    logger.warning(
                        "Versioned workspace purge error for prefix=%s; falling back to list_objects_v2: %s",
                        prefix,
                        exc,
                    )

            # Fallback / supplement for unversioned listings or mocks
            try:
                remaining_keys = self.list_object_keys_by_prefix(prefix)
            except Exception as exc:
                failed.append({"object_key": prefix, "error": str(exc)})
                continue

            if remaining_keys or not handled_via_versions:
                if remaining_keys:
                    batch_res = self.delete_objects_batch(remaining_keys, purge_all_versions=True)
                    deleted_keys_set.update(batch_res["deleted_keys"])
                    failed.extend(batch_res["failed"])

        permission_denied = bool(failed) and all(
            "permission denied" in str(item.get("error", "")).lower()
            or "accessdenied" in str(item.get("error", "")).lower()
            or "403" in str(item.get("error", ""))
            for item in failed
        )
        return {
            "deleted_keys": sorted(deleted_keys_set),
            "failed": failed,
            "failed_keys": sorted({item["object_key"] for item in failed}),
            "aborted_multipart_count": aborted_multipart_count,
            "failed_multipart": failed_multipart,
            "permission_denied": permission_denied,
        }

    def put_json_object(self, object_key: str, data: Dict[str, Any]) -> bool:
        """Best-effort persist small JSON metadata inside Backblaze B2 under temporary/."""
        validated_key = self.validate_object_key(object_key, required_prefix="temporary/")
        if self._injected_s3_client is None and self.settings.missing_b2_fields():
            return False
        try:
            payload = json.dumps(data, separators=(",", ":")).encode("utf-8")
            self.client.put_object(
                Bucket=self.bucket_name,
                Key=validated_key,
                Body=payload,
                ContentType="application/json",
            )
            return True
        except Exception as exc:
            logger.debug("Non-fatal state persist skip key=%s: %s", validated_key, exc)
            return False

    def get_json_object(self, object_key: str) -> Optional[Dict[str, Any]]:
        """Best-effort retrieve JSON metadata persisted under temporary/."""
        validated_key = self.validate_object_key(object_key, required_prefix="temporary/")
        if self._injected_s3_client is None and self.settings.missing_b2_fields():
            return None
        try:
            resp = self.client.get_object(Bucket=self.bucket_name, Key=validated_key)
            body = resp.get("Body") if isinstance(resp, dict) else None
            if body is None or not hasattr(body, "read"):
                return None
            raw = body.read()
            if isinstance(raw, bytearray):
                raw = bytes(raw)
            if not isinstance(raw, (bytes, str)):
                return None
            if isinstance(raw, bytes):
                raw = raw.decode("utf-8")
            parsed = json.loads(raw)
            return parsed if isinstance(parsed, dict) else None
        except Exception:
            return None

    @staticmethod
    def new_identifier(prefix: str = "") -> str:
        raw = uuid.uuid4().hex[:16]
        return f"{prefix}_{raw}" if prefix else raw
