"""Stage 1: Pre-flight SHA-256 deduplication, in-memory PDF decryption, and text-layer check."""

from __future__ import annotations

import hashlib
import io
from collections.abc import Callable
from pathlib import Path

import pdfplumber
import pikepdf
from pydantic import BaseModel, ConfigDict, Field

from parser.exceptions import (
    DuplicateStatementError,
    InvalidPasswordError,
    PasswordRequiredError,
    ScannedPdfNotSupportedError,
)


class PreflightResult(BaseModel):
    """Validated in-memory PDF artifact produced by Stage 1."""

    model_config = ConfigDict(frozen=True)

    file_sha256: str = Field(min_length=64, max_length=64)
    filename: str | None = None
    was_encrypted: bool
    page_count: int = Field(ge=1)
    first_page_text: str
    unlocked_pdf_bytes: bytes


def compute_sha256(raw_bytes: bytes) -> str:
    """Compute a deterministic lowercase SHA-256 hex digest of raw PDF bytes."""
    return hashlib.sha256(raw_bytes).hexdigest()


def _unlock_pdf_in_memory(raw_bytes: bytes, password: str | None) -> tuple[bytes, bool]:
    """Open a PDF strictly in-memory with pikepdf and return (unlocked_bytes, was_encrypted).

    Security invariant: passwords are never logged, persisted, cached, or included
    in exception messages.
    """
    try:
        with pikepdf.open(io.BytesIO(raw_bytes), password=password or "") as pdf:
            was_encrypted = bool(pdf.is_encrypted)
            out_buffer = io.BytesIO()
            pdf.save(out_buffer)
            return out_buffer.getvalue(), was_encrypted
    except pikepdf.PasswordError as exc:
        if password is None:
            raise PasswordRequiredError(
                "PDF is password-protected; provide a password to unlock it in memory."
            ) from exc
        raise InvalidPasswordError(
            "The provided password failed to unlock the encrypted PDF."
        ) from exc


def run_preflight(
    source: Path | str | bytes,
    *,
    password: str | None = None,
    filename: str | None = None,
    duplicate_checker: Callable[[str], bool] | None = None,
) -> PreflightResult:
    """Execute Stage 1 pre-flight checks on a raw PDF file or byte payload.

    1. Compute raw SHA-256 hash and reject duplicates when duplicate_checker matches.
    2. Unlock encrypted PDFs strictly in-memory via pikepdf.
    3. Verify extractable text layer via pdfplumber (reject image-only/scanned PDFs).
    """
    if isinstance(source, (Path, str)):
        path = Path(source)
        raw_bytes = path.read_bytes()
        resolved_filename = filename or path.name
    elif isinstance(source, bytes):
        raw_bytes = source
        resolved_filename = filename
    else:
        raise TypeError(f"Unsupported PDF source type: {type(source).__name__}")

    file_sha256 = compute_sha256(raw_bytes)
    if duplicate_checker is not None and duplicate_checker(file_sha256):
        raise DuplicateStatementError(file_sha256)

    unlocked_bytes, was_encrypted = _unlock_pdf_in_memory(raw_bytes, password)

    with pdfplumber.open(io.BytesIO(unlocked_bytes)) as pdf:
        page_count = len(pdf.pages)
        page_texts = [(page.extract_text() or "") for page in pdf.pages]

    if page_count == 0 or not any(text.strip() for text in page_texts):
        raise ScannedPdfNotSupportedError(
            "PDF has no extractable text layer; scanned or image-only PDFs are not supported."
        )

    return PreflightResult(
        file_sha256=file_sha256,
        filename=resolved_filename,
        was_encrypted=was_encrypted,
        page_count=page_count,
        first_page_text=page_texts[0],
        unlocked_pdf_bytes=unlocked_bytes,
    )
