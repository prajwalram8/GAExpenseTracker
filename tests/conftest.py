"""Shared pytest fixtures for Phase 1 statement parser tests."""

from __future__ import annotations

from pathlib import Path

import pytest

from parser.db import ExpenseTrackerDB
from tests.generate_fixtures import DEFAULT_FIXTURES_DIR, generate_all_fixtures


@pytest.fixture(scope="session")
def fixtures_dir() -> Path:
    """Ensure synthetic PDF fixtures exist under tests/fixtures/."""
    generate_all_fixtures(DEFAULT_FIXTURES_DIR)
    return DEFAULT_FIXTURES_DIR


@pytest.fixture
def clean_pdf_path(fixtures_dir: Path) -> Path:
    return fixtures_dir / "clean_statement.pdf"


@pytest.fixture
def encrypted_pdf_path(fixtures_dir: Path) -> Path:
    return fixtures_dir / "encrypted_statement.pdf"


@pytest.fixture
def corrupted_pdf_path(fixtures_dir: Path) -> Path:
    return fixtures_dir / "corrupted_balance.pdf"


@pytest.fixture
def scanned_pdf_path(fixtures_dir: Path) -> Path:
    return fixtures_dir / "scanned_statement.pdf"


@pytest.fixture
def signed_amount_pdf_path(fixtures_dir: Path) -> Path:
    return fixtures_dir / "signed_amount_statement.pdf"


@pytest.fixture
def credit_card_pdf_path(fixtures_dir: Path) -> Path:
    return fixtures_dir / "credit_card_statement.pdf"


@pytest.fixture
def indian_pdf_path(fixtures_dir: Path) -> Path:
    return fixtures_dir / "indian_statement.pdf"


@pytest.fixture
def european_pdf_path(fixtures_dir: Path) -> Path:
    return fixtures_dir / "european_statement.pdf"


@pytest.fixture
def temp_db(tmp_path: Path) -> ExpenseTrackerDB:
    db = ExpenseTrackerDB(tmp_path / "test_expenses.db")
    db.init_schema()
    yield db
    db.close()
