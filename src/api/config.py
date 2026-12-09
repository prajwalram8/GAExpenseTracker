"""Local-first runtime configuration for the Phase 2 FastAPI server."""

from __future__ import annotations

import os
from pathlib import Path

DEFAULT_DB_PATH = Path("data/expenses.db")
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
