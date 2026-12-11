from functools import lru_cache

from config.settings import Settings, get_settings
from services.storage_service import B2StorageService
from services.video_service import VideoService


def get_app_settings() -> Settings:
    """FastAPI dependency returning validated application settings."""
    return get_settings()


@lru_cache()
def get_storage_service() -> B2StorageService:
    """Singleton Backblaze B2 storage service instance."""
    return B2StorageService(settings=get_settings())


@lru_cache()
def get_video_service() -> VideoService:
    """Singleton Video metadata & URL orchestration service."""
    return VideoService(settings=get_settings(), storage=get_storage_service())
