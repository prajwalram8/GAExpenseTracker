"""Unit tests for Stage 1: pre-flight SHA-256 deduplication, decryption, and text check."""

from __future__ import annotations

import logging
from pathlib import Path

import pytest

from parser.exceptions import (
    DuplicateStatementError,
    InvalidPasswordError,
    PasswordRequiredError,
    ScannedPdfNotSupportedError,
)
from parser.preflight import compute_sha256, run_preflight
from tests.generate_fixtures import ENCRYPTED_FIXTURE_PASSWORD


def test_compute_sha256_is_deterministic(clean_pdf_path: Path) -> None:
    raw = clean_pdf_path.read_bytes()
    digest_1 = compute_sha256(raw)
    digest_2 = compute_sha256(raw)
    assert digest_1 == digest_2
    assert len(digest_1) == 64


def test_preflight_rejects_duplicate_sha256(clean_pdf_path: Path) -> None:
    expected_hash = compute_sha256(clean_pdf_path.read_bytes())

    with pytest.raises(DuplicateStatementError) as exc_info:
        run_preflight(
            clean_pdf_path,
            duplicate_checker=lambda sha: sha == expected_hash,
        )
    assert exc_info.value.file_sha256 == expected_hash


def test_preflight_encrypted_without_password_raises_password_required(
    encrypted_pdf_path: Path,
) -> None:
    with pytest.raises(PasswordRequiredError):
        run_preflight(encrypted_pdf_path)


def test_preflight_encrypted_with_wrong_password_raises_invalid_password_without_leaking(
    encrypted_pdf_path: Path,
    caplog: pytest.LogCaptureFixture,
) -> None:
    secret_wrong_pw = "super_secret_wrong_pw_999"
    with caplog.at_level(logging.DEBUG):
        with pytest.raises(InvalidPasswordError) as exc_info:
            run_preflight(encrypted_pdf_path, password=secret_wrong_pw)

    assert secret_wrong_pw not in str(exc_info.value)
    assert secret_wrong_pw not in caplog.text


def test_preflight_encrypted_with_valid_password_unlocks_in_memory(
    encrypted_pdf_path: Path,
    caplog: pytest.LogCaptureFixture,
) -> None:
    with caplog.at_level(logging.DEBUG):
        result = run_preflight(
            encrypted_pdf_path, password=ENCRYPTED_FIXTURE_PASSWORD
        )

    assert result.was_encrypted is True
    assert result.page_count == 2
    assert "Acme Synthetic Bank" in result.first_page_text
    assert ENCRYPTED_FIXTURE_PASSWORD not in caplog.text


def test_preflight_rejects_scanned_pdf_without_text_layer(
    scanned_pdf_path: Path,
) -> None:
    with pytest.raises(ScannedPdfNotSupportedError):
        run_preflight(scanned_pdf_path)
