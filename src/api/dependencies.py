"""FastAPI dependency providers for SQLite sessions and parser registry."""

from __future__ import annotations

from collections.abc import Iterator

from fastapi import Request

from parser.db import ExpenseTrackerDB
from parser.registry import ParserRegistry


def get_db(request: Request) -> Iterator[ExpenseTrackerDB]:
    """Open a per-request SQLite repository connection and close it cleanly."""
    db = ExpenseTrackerDB(request.app.state.db_path)
    try:
        yield db
    finally:
        db.close()


def get_registry() -> ParserRegistry:
    """Return the default ParserRegistry pre-loaded with built-in bank adapters."""
    return ParserRegistry.with_default_adapters()
