"""Local-first runtime configuration for the FastAPI server."""

from __future__ import annotations

import os
from pathlib import Path

DEFAULT_DB_PATH = Path("data/expenses.db")
DEFAULT_STATIC_DIR = Path(__file__).resolve().parents[2] / "frontend" / "dist"
DEFAULT_CORS_ORIGINS: tuple[str, ...] = (
    "http://localhost:5173",
    "http://127.0.0.1:5173",
)


def resolve_db_path(explicit_path: Path | str | None = None) -> Path:
    """Resolve the local SQLite database path from argument, env var, or default."""
    if explicit_path is not None:
        return Path(explicit_path)
    env_val = os.environ.get("EXPENSE_TRACKER_DB_PATH")
    if env_val:
        return Path(env_val)
    return DEFAULT_DB_PATH


def resolve_static_dir(explicit_dir: Path | str | None = None) -> Path:
    """Resolve the built frontend static directory from argument, env var, or default."""
    if explicit_dir is not None:
        return Path(explicit_dir)
    env_val = os.environ.get("EXPENSE_TRACKER_STATIC_DIR")
    if env_val:
        return Path(env_val)
    return DEFAULT_STATIC_DIR


def resolve_cors_origins() -> list[str]:
    """Return allowed CORS origins, including any comma-separated overrides from env."""
    origins = list(DEFAULT_CORS_ORIGINS)
    extra = os.environ.get("EXPENSE_TRACKER_CORS_ORIGINS", "")
    for item in extra.split(","):
        cleaned = item.strip()
        if cleaned and cleaned not in origins:
            origins.append(cleaned)
    return origins
