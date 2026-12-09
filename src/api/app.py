"""FastAPI application factory for the local-first personal expense tracker."""

from __future__ import annotations

from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from api.config import DEFAULT_CORS_ORIGINS, resolve_db_path
from api.routes.categorization import router as categorization_router
from api.routes.insights import router as insights_router
from api.routes.ledger import router as ledger_router
from api.routes.statements import router as statements_router
from parser.db import ExpenseTrackerDB


def create_app(db_path: Path | str | None = None) -> FastAPI:
    """Create and configure the FastAPI application (Phases 1-3)."""
    resolved_db_path = resolve_db_path(db_path)

    @asynccontextmanager
    async def lifespan(application: FastAPI) -> Any:
        with ExpenseTrackerDB(application.state.db_path) as db:
            db.init_schema()
        yield

    application = FastAPI(
        title="Local-First Personal Expense Tracker API",
        version="0.3.0",
        lifespan=lifespan,
    )
    application.state.db_path = resolved_db_path

    application.add_middleware(
        CORSMiddleware,
        allow_origins=list(DEFAULT_CORS_ORIGINS),
        allow_credentials=False,
        allow_methods=["*"],
        allow_headers=["*"],
    )

    @application.get("/api/health", tags=["system"])
    def health() -> dict[str, str]:
        return {"status": "ok", "phase": "3"}

    application.include_router(statements_router, prefix="/api")
    application.include_router(ledger_router, prefix="/api")
    application.include_router(categorization_router, prefix="/api")
    application.include_router(insights_router, prefix="/api")
    return application


app = create_app()
