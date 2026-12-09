"""End-to-end 6-stage deterministic PDF bank statement ingestion pipeline."""

from __future__ import annotations

import io
from pathlib import Path

import pdfplumber

from parser.db import ExpenseTrackerDB
from parser.models import IngestionResult
from parser.preflight import run_preflight
from parser.registry import ParserRegistry
from parser.validator import validate_statement


class StatementIngestionPipeline:
    """Orchestrates Stages 1-6: preflight -> registry -> extract -> normalize -> validate -> stage."""

    def __init__(
        self,
        db: ExpenseTrackerDB,
        registry: ParserRegistry | None = None,
    ) -> None:
        self.db = db
        self.registry = registry or ParserRegistry()

    def ingest(
        self,
        source: Path | str | bytes,
        *,
        password: str | None = None,
        filename: str | None = None,
    ) -> IngestionResult:
        """Run all 6 stages for a PDF statement and persist into SQLite staging tables."""
        # Stage 1: Pre-flight SHA-256 deduplication, in-memory decryption, text-layer check.
        preflight = run_preflight(
            source,
            password=password,
            filename=filename,
            duplicate_checker=self.db.statement_exists,
        )

        # Stages 2-4: Adapter resolution, coordinate-aware extraction, normalization & provenance.
        with pdfplumber.open(io.BytesIO(preflight.unlocked_pdf_bytes)) as pdf:
            parsed = self.registry.parse(preflight.first_page_text, pdf)

        # Stage 5: Verification gate (0.00 tolerance reconciliation + running balance + sanity).
        report = validate_statement(parsed)

        # Stage 6: SQLite staging persistence (never auto-commits to `transactions`).
        statement_id = self.db.save_staged_statement(
            file_sha256=preflight.file_sha256,
            source_filename=preflight.filename,
            was_encrypted=preflight.was_encrypted,
            parsed=parsed,
            report=report,
        )

        return IngestionResult(
            statement_id=statement_id,
            file_sha256=preflight.file_sha256,
            was_encrypted=preflight.was_encrypted,
            parsed_statement=parsed,
            validation_report=report,
        )
