from functools import lru_cache

from config.settings import Settings, get_settings
from services.processing_service import ProcessingService
from services.storage_service import B2StorageService
from services.transcription_service import TranscriptionAndBrollService
from services.video_service import VideoService


def get_app_settings() -> Settings:
    """FastAPI dependency returning active application settings (reloaded if .env changes)."""
    return get_settings()


@lru_cache()
def get_storage_service() -> B2StorageService:
    """Singleton Backblaze B2 storage service backed by dynamic active settings."""
    return B2StorageService()


@lru_cache()
def get_video_service() -> VideoService:
    """Singleton Video metadata & URL orchestration service."""
    return VideoService(storage=get_storage_service())


@lru_cache()
def get_processing_service() -> ProcessingService:
    """Singleton asynchronous video processing service."""
    return ProcessingService(
        storage=get_storage_service(),
        video_service=get_video_service(),
    )


@lru_cache()
def get_broll_service() -> TranscriptionAndBrollService:
    """Singleton transcription, keyword, stock footage, and B-roll composition service."""
    return TranscriptionAndBrollService(
        storage=get_storage_service(),
        video_service=get_video_service(),
        processing_service=get_processing_service(),
    )
