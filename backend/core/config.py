"""
core/config.py - Centralized configuration and secrets management.

Provides unified retrieval of environment variables and API keys across:
- Local development (.env file via python-dotenv / os.environ)
- Production deployments (Render / container environment variables)

Security:
- Never prints, logs, or exposes raw secrets/API keys.
- Fails gracefully with actionable guidance.
"""

import os
from pathlib import Path
from typing import Optional

try:
    from dotenv import load_dotenv

    # Load .env from backend directory or repository root if present
    _core_dir = Path(__file__).resolve().parent
    _backend_dir = _core_dir.parent
    _root_dir = _backend_dir.parent
    for _env_path in (_backend_dir / ".env", _root_dir / ".env"):
        if _env_path.exists():
            load_dotenv(dotenv_path=_env_path, override=False)
    load_dotenv(override=False)
except ImportError:
    pass


def get_secret(key: str, default: Optional[str] = None) -> Optional[str]:
    """
    Retrieve a configuration secret or API key from environment variables.

    Order of precedence:
    1. Exact environment variable (e.g., GROQ_API_KEY)
    2. Lowercase environment variable (e.g., groq_api_key)
    3. Default fallback value
    """
    env_val = os.getenv(key)
    if env_val is not None and str(env_val).strip():
        return str(env_val).strip()

    env_val_lower = os.getenv(key.lower())
    if env_val_lower is not None and str(env_val_lower).strip():
        return str(env_val_lower).strip()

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
            f"{display_name} not found. Please ensure '{key}' is configured in your "
            f"backend .env file or deployment environment variables."
        )
        if help_context:
            msg += f" {help_context}"
        raise ValueError(msg)
    return val


def get_groq_api_key() -> str:
    """Retrieve the Groq API key from environment variables."""
    return get_required_secret("GROQ_API_KEY", friendly_name="Groq API key")


def get_pixabay_api_key() -> str:
    """Retrieve the Pixabay API key from environment variables."""
    return get_required_secret("PIXABAY_API_KEY", friendly_name="Pixabay API key")


def mask_secret(value: Optional[str]) -> str:
    """Return a masked representation of a secret for safe diagnostics."""
    if not value:
        return "<not set>"
    val_str = str(value).strip()
    if len(val_str) <= 8:
        return "********"
    return f"{val_str[:4]}...{val_str[-4:]}"
