from functools import lru_cache
from pathlib import Path
from typing import List, Optional
from pydantic import Field, field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


BACKEND_DIR = Path(__file__).resolve().parent.parent
ROOT_DIR = BACKEND_DIR.parent


def _resolve_env_files() -> tuple[str, ...]:
    candidates = []
    for p in (BACKEND_DIR / ".env", ROOT_DIR / ".env"):
        if p.exists():
            candidates.append(str(p))
    return tuple(candidates) if candidates else (str(BACKEND_DIR / ".env"),)


class Settings(BaseSettings):
    """Centralized backend configuration loaded from environment variables."""

    model_config = SettingsConfigDict(
        env_file=_resolve_env_files(),
        env_file_encoding="utf-8",
        extra="ignore",
        case_sensitive=False,
    )

    APP_NAME: str = "AIdeo API"
    APP_ENV: str = Field(default="development")
    LOG_LEVEL: str = Field(default="INFO")
    FRONTEND_ORIGIN: str = Field(default="http://localhost:5173")

    # Backblaze B2 S3-compatible configuration
    B2_ENDPOINT_URL: Optional[str] = Field(default=None)
    B2_REGION: Optional[str] = Field(default=None)
    B2_BUCKET_NAME: Optional[str] = Field(default=None)
    B2_ACCESS_KEY_ID: Optional[str] = Field(default=None)
    B2_SECRET_ACCESS_KEY: Optional[str] = Field(default=None)

    # External AI & Stock APIs
    GROQ_API_KEY: Optional[str] = Field(default=None)
    PIXABAY_API_KEY: Optional[str] = Field(default=None)

    # Processing & Upload Safety Limits
    MAX_UPLOAD_SIZE_MB: int = Field(default=1024, ge=1, le=2048)
    MAX_CONCURRENT_JOBS: int = Field(default=2, ge=1, le=16)
    PRESIGNED_URL_EXPIRY_SECONDS: int = Field(default=900, ge=60, le=86400)
    MAX_VIDEO_DURATION_SECONDS: float = Field(default=600.0, ge=5.0, le=3600.0)
    MULTIPART_THRESHOLD_MB: int = Field(default=16, ge=5, le=128)
    MULTIPART_PART_SIZE_MB: int = Field(default=16, ge=5, le=128)

    # Local ephemeral scratch space (never permanent storage)
    TEMP_DIR: Path = Field(default=BACKEND_DIR / "temp")

    @field_validator("APP_ENV")
    @classmethod
    def validate_app_env(cls, v: str) -> str:
        normalized = (v or "development").strip().lower()
        if normalized not in {"development", "staging", "production", "test"}:
            raise ValueError("APP_ENV must be one of: development, staging, production, test")
        return normalized

    @field_validator("B2_ENDPOINT_URL")
    @classmethod
    def validate_b2_endpoint(cls, v: Optional[str]) -> Optional[str]:
        if v is None or not str(v).strip():
            return None
        cleaned = str(v).strip().rstrip("/")
        if not (cleaned.startswith("https://") or cleaned.startswith("http://")):
            raise ValueError("B2_ENDPOINT_URL must start with https:// or http://")
        return cleaned

    @property
    def max_upload_size_bytes(self) -> int:
        return self.MAX_UPLOAD_SIZE_MB * 1024 * 1024

    @property
    def max_upload_size_display(self) -> str:
        if self.MAX_UPLOAD_SIZE_MB >= 1024 and self.MAX_UPLOAD_SIZE_MB % 1024 == 0:
            return f"{self.MAX_UPLOAD_SIZE_MB // 1024} GB"
        if self.MAX_UPLOAD_SIZE_MB >= 1024:
            return f"{self.MAX_UPLOAD_SIZE_MB / 1024:.2f} GB"
        return f"{self.MAX_UPLOAD_SIZE_MB} MB"

    @property
    def multipart_threshold_bytes(self) -> int:
        return self.MULTIPART_THRESHOLD_MB * 1024 * 1024

    @property
    def multipart_part_size_bytes(self) -> int:
        return self.MULTIPART_PART_SIZE_MB * 1024 * 1024

    @property
    def cors_origins(self) -> List[str]:
        raw = (self.FRONTEND_ORIGIN or "").strip()
        if not raw:
            return ["http://localhost:5173"]
        origins = [o.strip().rstrip("/") for o in raw.split(",") if o.strip()]
        if self.APP_ENV == "production" and "*" in origins:
            raise ValueError("Wildcard '*' in FRONTEND_ORIGIN is not permitted in production.")
        return origins

    @property
    def is_b2_configured(self) -> bool:
        return all(
            bool(val and str(val).strip())
            for val in (
                self.B2_ENDPOINT_URL,
                self.B2_REGION,
                self.B2_BUCKET_NAME,
                self.B2_ACCESS_KEY_ID,
                self.B2_SECRET_ACCESS_KEY,
            )
        )

    @property
    def is_groq_configured(self) -> bool:
        return bool(self.GROQ_API_KEY and self.GROQ_API_KEY.strip())

    @property
    def is_pixabay_configured(self) -> bool:
        return bool(self.PIXABAY_API_KEY and self.PIXABAY_API_KEY.strip())

    def missing_b2_fields(self) -> List[str]:
        fields = {
            "B2_ENDPOINT_URL": self.B2_ENDPOINT_URL,
            "B2_REGION": self.B2_REGION,
            "B2_BUCKET_NAME": self.B2_BUCKET_NAME,
            "B2_ACCESS_KEY_ID": self.B2_ACCESS_KEY_ID,
            "B2_SECRET_ACCESS_KEY": self.B2_SECRET_ACCESS_KEY,
        }
        return [name for name, val in fields.items() if not (val and str(val).strip())]

    def validate_startup_config(self) -> List[str]:
        """
        Validate configuration at startup.
        In production, missing critical settings raise RuntimeError.
        In development/test, returns human-readable warnings so local inspection/testing works.
        """
        warnings: List[str] = []

        # Validate CORS configuration immediately
        _ = self.cors_origins

        missing_b2 = self.missing_b2_fields()
        if missing_b2:
            warnings.append(
                f"Backblaze B2 storage is not fully configured (missing: {', '.join(missing_b2)})."
            )

        if not self.is_groq_configured:
            warnings.append("GROQ_API_KEY is not configured; transcription and keyword generation will fail until set.")

        if not self.is_pixabay_configured:
            warnings.append("PIXABAY_API_KEY is not configured; stock footage search will fail until set.")

        if self.APP_ENV == "production" and missing_b2:
            raise RuntimeError(
                "Invalid production configuration: " + " ".join(warnings)
            )

        self.TEMP_DIR.mkdir(parents=True, exist_ok=True)
        return warnings


@lru_cache()
def get_settings() -> Settings:
    return Settings()
