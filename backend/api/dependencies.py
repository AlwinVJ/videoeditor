from config.settings import Settings, get_settings


def get_app_settings() -> Settings:
    """FastAPI dependency returning validated application settings."""
    return get_settings()
