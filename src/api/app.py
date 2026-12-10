"""FastAPI application factory for the local-first personal expense tracker."""

from __future__ import annotations

from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

from api.config import resolve_cors_origins, resolve_db_path, resolve_static_dir
from api.routes.categorization import router as categorization_router
from api.routes.insights import router as insights_router
from api.routes.ledger import router as ledger_router
from api.routes.statements import router as statements_router
from parser.db import ExpenseTrackerDB


def create_app(
    db_path: Path | str | None = None,
    static_dir: Path | str | None = None,
) -> FastAPI:
    """Create and configure the FastAPI application (Phases 1-3 + static SPA serving)."""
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
        allow_origins=resolve_cors_origins(),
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

    resolved_static = resolve_static_dir(static_dir)
    if (resolved_static / "index.html").is_file():
        static_root = resolved_static.resolve()
        assets_dir = static_root / "assets"
        if assets_dir.is_dir():
            application.mount(
                "/assets",
                StaticFiles(directory=str(assets_dir)),
                name="static-assets",
            )

        @application.get("/{full_path:path}", include_in_schema=False)
        def serve_spa(full_path: str) -> FileResponse:
            if full_path == "api" or full_path.startswith("api/"):
                raise HTTPException(status_code=404, detail="Not Found")
            if full_path:
                candidate = (static_root / full_path).resolve()
                if candidate.is_relative_to(static_root) and candidate.is_file():
                    return FileResponse(candidate)
            return FileResponse(static_root / "index.html")

    return application


app = create_app()
