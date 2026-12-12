"""
core/config.py - Centralized configuration and secrets retrieval.

Delegates `.env` resolution and precedence cleanly to `config.settings.Settings`:
1. Operating system environment variables (`os.environ`)
2. `backend/.env`
3. Repository root `.env`

Security:
- Never prints, logs, or exposes raw secrets/API keys.
- Fails gracefully with actionable guidance.
"""

import os
from typing import Optional

from config.settings import get_settings, is_placeholder_value


def get_secret(key: str, default: Optional[str] = None) -> Optional[str]:
    """
    Retrieve a configuration secret or API key.

    Order of precedence:
    1. Exact OS environment variable (e.g., GROQ_API_KEY)
    2. Lowercase OS environment variable (e.g., groq_api_key)
    3. Centralized `Settings` (backed by backend/.env > root .env)
    4. Default fallback value
    """
    for candidate_key in (key, key.lower()):
        env_val = os.getenv(candidate_key)
        if env_val is not None:
            cleaned = str(env_val).strip()
            if cleaned and not is_placeholder_value(cleaned):
                return cleaned

    settings = get_settings()
    settings_val = getattr(settings, key.upper(), None)
    if settings_val is not None:
        cleaned = str(settings_val).strip()
        if cleaned and not is_placeholder_value(cleaned):
            return cleaned

    return default


def get_required_secret(
    key: str,
    friendly_name: Optional[str] = None,
    help_context: Optional[str] = None,
) -> str:
    """
    Retrieve a required configuration secret or raise an actionable ValueError.
    """
    val = get_secret(key)
    if not val:
        display_name = friendly_name or key
        msg = (
            f"{display_name} not found. Please ensure '{key}' is configured in "
            f"backend/.env or deployment environment variables."
        )
        if help_context:
            msg += f" {help_context}"
        raise ValueError(msg)
    return val


def get_groq_api_key() -> str:
    """Retrieve the Groq API key from centralized configuration."""
    return get_required_secret("GROQ_API_KEY", friendly_name="Groq API key")


def get_pixabay_api_key() -> str:
    """Retrieve the Pixabay API key from centralized configuration."""
    return get_required_secret("PIXABAY_API_KEY", friendly_name="Pixabay API key")


def mask_secret(value: Optional[str]) -> str:
    """Return a masked representation of a secret for safe diagnostics."""
    if not value:
        return "<not set>"
    val_str = str(value).strip()
    if len(val_str) <= 8:
        return "********"
    return f"{val_str[:4]}...{val_str[-4:]}"
