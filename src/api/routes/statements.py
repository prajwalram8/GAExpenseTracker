"""FastAPI routes for PDF upload, batch ingestion, staging review, coverage, and approval."""

from __future__ import annotations

import json
from typing import Any

from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, Response, UploadFile, status
from fastapi.responses import JSONResponse

from api.dependencies import get_db, get_registry
from api.schemas import (
    ApiErrorDTO,
    ApproveStatementRequestDTO,
    ApproveStatementResponseDTO,
    BatchUploadItemResultDTO,
    BatchUploadResponseDTO,
    CoverageCellDTO,
    CoverageMatrixResponseDTO,
    StagingPatchResponseDTO,
    StagingTransactionDTO,
    StagingTransactionPatchDTO,
    StatementDetailDTO,
    StatementSummaryDTO,
    ValidationIssueDTO,
)
from parser.db import ExpenseTrackerDB, _UNSET
from parser.exceptions import (
    DuplicateStatementError,
    FlaggedApprovalRequiresOverrideError,
    InvalidPasswordError,
    PasswordRequiredError,
    ScannedPdfNotSupportedError,
    StagingTransactionNotFoundError,
    StatementAlreadyApprovedError,
    StatementNotFoundError,
    StatementParseError,
)
from parser.pipeline import StatementIngestionPipeline
from parser.registry import ParserRegistry

router = APIRouter(tags=["statements"])


def _error_response(
    status_code: int,
    error_code: str,
    message: str,
    details: dict[str, Any] | None = None,
) -> JSONResponse:
    payload = ApiErrorDTO(error_code=error_code, message=message, details=details)
    return JSONResponse(status_code=status_code, content=payload.model_dump())


def _build_statement_detail(
    db: ExpenseTrackerDB, statement_id: int
) -> StatementDetailDTO:
    rec = db.get_statement(statement_id)
    if rec is None:
        raise StatementNotFoundError(f"Statement {statement_id} not found.")
    staged_rows = db.get_staging_transactions(statement_id)
    return StatementDetailDTO(
        statement=StatementSummaryDTO.from_record(rec),
        validation_errors=[
            ValidationIssueDTO(**err) for err in rec.get("validation_errors", [])
        ],
        transactions=[StagingTransactionDTO.from_record(r) for r in staged_rows],
    )


@router.post(
    "/statements/upload",
    response_model=StatementDetailDTO,
    status_code=status.HTTP_201_CREATED,
)
async def upload_statement(
    file: UploadFile = File(...),
    password: str | None = Form(default=None),
    db: ExpenseTrackerDB = Depends(get_db),
    registry: ParserRegistry = Depends(get_registry),
) -> StatementDetailDTO | JSONResponse:
    """Ingest a single PDF statement into staging (password handled strictly in-memory)."""
    raw_bytes = await file.read()
    filename = file.filename or "statement.pdf"
    if not raw_bytes:
        return _error_response(
            status.HTTP_422_UNPROCESSABLE_CONTENT,
            "EMPTY_FILE",
            "Uploaded file is empty.",
        )

    pipeline = StatementIngestionPipeline(db=db, registry=registry)
    # Treat empty string form field as omitted password so missing password triggers PASSWORD_REQUIRED.
    effective_password = password if (password is not None and password != "") else None

    try:
        result = pipeline.ingest(
            raw_bytes,
            password=effective_password,
            filename=filename,
        )
    except DuplicateStatementError as exc:
        return _error_response(
            status.HTTP_409_CONFLICT,
            "DUPLICATE_STATEMENT",
            "This PDF statement has already been ingested.",
            details={"file_sha256": exc.file_sha256},
        )
    except PasswordRequiredError:
        return _error_response(
            status.HTTP_422_UNPROCESSABLE_CONTENT,
            "PASSWORD_REQUIRED",
            "This PDF is password-protected. Provide a password to unlock it in memory.",
        )
    except InvalidPasswordError:
        return _error_response(
            status.HTTP_422_UNPROCESSABLE_CONTENT,
            "INVALID_PASSWORD",
            "The provided password could not unlock this PDF.",
        )
    except ScannedPdfNotSupportedError:
        return _error_response(
            status.HTTP_422_UNPROCESSABLE_CONTENT,
            "SCANNED_PDF_NOT_SUPPORTED",
            "Scanned or image-only PDFs without an extractable text layer are not supported.",
        )
    except StatementParseError as exc:
        return _error_response(
            status.HTTP_422_UNPROCESSABLE_CONTENT,
            "PARSE_ERROR",
            str(exc),
        )

    return _build_statement_detail(db, result.statement_id)


@router.post(
    "/statements/upload-batch",
    response_model=BatchUploadResponseDTO,
)
async def upload_statements_batch(
    files: list[UploadFile] = File(...),
    passwords_json: str | None = Form(default=None),
    db: ExpenseTrackerDB = Depends(get_db),
    registry: ParserRegistry = Depends(get_registry),
) -> BatchUploadResponseDTO:
    """Ingest multiple PDF statements in a single batch with per-file structured outcomes."""
    passwords_map: dict[str, str] = {}
    if passwords_json:
        try:
            parsed_map = json.loads(passwords_json)
            if isinstance(parsed_map, dict):
                passwords_map = {
                    str(k): str(v) for k, v in parsed_map.items() if v is not None and str(v) != ""
                }
        except json.JSONDecodeError as exc:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="passwords_json must be a valid JSON object mapping filenames to passwords.",
            ) from exc

    pipeline = StatementIngestionPipeline(db=db, registry=registry)
    results: list[BatchUploadItemResultDTO] = []
    staged_count = 0
    error_count = 0

    for upload in files:
        filename = upload.filename or "statement.pdf"
        raw_bytes = await upload.read()
        if not raw_bytes:
            error_count += 1
            results.append(
                BatchUploadItemResultDTO(
                    filename=filename,
                    status="PARSE_ERROR",
                    message="Uploaded file is empty.",
                )
            )
            continue

        file_pw = passwords_map.get(filename)
        try:
            res = pipeline.ingest(raw_bytes, password=file_pw, filename=filename)
            stmt_rec = db.get_statement(res.statement_id)
            assert stmt_rec is not None
            staged_count += 1
            results.append(
                BatchUploadItemResultDTO(
                    filename=filename,
                    status="STAGED",
                    message=f"Staged {stmt_rec['transaction_count']} transactions ({stmt_rec['reconciliation_status']}).",
                    statement=StatementSummaryDTO.from_record(stmt_rec),
                )
            )
        except DuplicateStatementError:
            error_count += 1
            results.append(
                BatchUploadItemResultDTO(
                    filename=filename,
                    status="DUPLICATE",
                    message="Statement was already ingested (matching SHA-256).",
                )
            )
        except PasswordRequiredError:
            error_count += 1
            results.append(
                BatchUploadItemResultDTO(
                    filename=filename,
                    status="PASSWORD_REQUIRED",
                    message="Password required to unlock this PDF.",
                )
            )
        except InvalidPasswordError:
            error_count += 1
            results.append(
                BatchUploadItemResultDTO(
                    filename=filename,
                    status="INVALID_PASSWORD",
                    message="The provided password failed to unlock this PDF.",
                )
            )
        except ScannedPdfNotSupportedError:
            error_count += 1
            results.append(
                BatchUploadItemResultDTO(
                    filename=filename,
                    status="SCANNED_PDF_NOT_SUPPORTED",
                    message="PDF contains no extractable text layer.",
                )
            )
        except StatementParseError as exc:
            error_count += 1
            results.append(
                BatchUploadItemResultDTO(
                    filename=filename,
                    status="PARSE_ERROR",
                    message=str(exc),
                )
            )

    return BatchUploadResponseDTO(
        results=results,
        staged_count=staged_count,
        error_count=error_count,
    )


@router.get("/statements", response_model=list[StatementSummaryDTO])
def list_statements(
    bank_name: str | None = Query(default=None),
    reconciliation_status: str | None = Query(default=None),
    approval_status: str | None = Query(default=None),
    db: ExpenseTrackerDB = Depends(get_db),
) -> list[StatementSummaryDTO]:
    """List ingested statements with optional status and bank filters."""
    records = db.list_statements(
        bank_name=bank_name,
        reconciliation_status=reconciliation_status,
        approval_status=approval_status,
    )
    return [StatementSummaryDTO.from_record(r) for r in records]


@router.get("/statements/coverage", response_model=CoverageMatrixResponseDTO)
def get_statement_coverage(
    db: ExpenseTrackerDB = Depends(get_db),
) -> CoverageMatrixResponseDTO:
    """Return Bank x Month coverage matrix across all ingested statements."""
    matrix = db.get_coverage_matrix()
    return CoverageMatrixResponseDTO(
        banks=matrix["banks"],
        months=matrix["months"],
        cells=[CoverageCellDTO(**cell) for cell in matrix["cells"]],
    )


@router.get("/statements/{statement_id}", response_model=StatementDetailDTO)
def get_statement_detail(
    statement_id: int,
    db: ExpenseTrackerDB = Depends(get_db),
) -> StatementDetailDTO | JSONResponse:
    """Return statement metadata, Stage 5 validation issues, and all staged rows."""
    try:
        return _build_statement_detail(db, statement_id)
    except StatementNotFoundError as exc:
        return _error_response(
            status.HTTP_404_NOT_FOUND, "STATEMENT_NOT_FOUND", str(exc)
        )


@router.patch("/staging/{staging_id}", response_model=StagingPatchResponseDTO)
def patch_staging_transaction(
    staging_id: int,
    payload: StagingTransactionPatchDTO,
    db: ExpenseTrackerDB = Depends(get_db),
) -> StagingPatchResponseDTO | JSONResponse:
    """Edit a staged transaction or reject/restore it, triggering live Stage 5 re-validation."""
    fields_set = payload.model_fields_set
    try:
        updated_stmt, updated_txn = db.update_staging_transaction(
            staging_id,
            transaction_date=payload.transaction_date if "transaction_date" in fields_set else _UNSET,
            post_date=payload.post_date if "post_date" in fields_set else _UNSET,
            description=payload.description if "description" in fields_set else _UNSET,
            reference=payload.reference if "reference" in fields_set else _UNSET,
            debit=payload.debit if "debit" in fields_set else _UNSET,
            credit=payload.credit if "credit" in fields_set else _UNSET,
            review_status=payload.review_status if "review_status" in fields_set else _UNSET,
        )
    except StagingTransactionNotFoundError as exc:
        return _error_response(
            status.HTTP_404_NOT_FOUND, "STAGING_TRANSACTION_NOT_FOUND", str(exc)
        )
    except StatementAlreadyApprovedError as exc:
        return _error_response(
            status.HTTP_409_CONFLICT, "STATEMENT_ALREADY_APPROVED", str(exc)
        )
    except (ValueError, TypeError) as exc:
        return _error_response(
            status.HTTP_422_UNPROCESSABLE_ENTITY, "VALIDATION_ERROR", str(exc)
        )

    return StagingPatchResponseDTO(
        statement=StatementSummaryDTO.from_record(updated_stmt),
        validation_errors=[
            ValidationIssueDTO(**err)
            for err in updated_stmt.get("validation_errors", [])
        ],
        transaction=StagingTransactionDTO.from_record(updated_txn),
    )


@router.post(
    "/statements/{statement_id}/approve",
    response_model=ApproveStatementResponseDTO,
)
def approve_statement(
    statement_id: int,
    payload: ApproveStatementRequestDTO,
    db: ExpenseTrackerDB = Depends(get_db),
) -> ApproveStatementResponseDTO | JSONResponse:
    """Explicit Staging Gate: commit non-rejected staged rows into the approved ledger."""
    try:
        outcome = db.approve_statement(
            statement_id,
            override_flagged=payload.override_flagged,
            approval_note=payload.approval_note,
        )
    except StatementNotFoundError as exc:
        return _error_response(
            status.HTTP_404_NOT_FOUND, "STATEMENT_NOT_FOUND", str(exc)
        )
    except StatementAlreadyApprovedError as exc:
        return _error_response(
            status.HTTP_409_CONFLICT, "STATEMENT_ALREADY_APPROVED", str(exc)
        )
    except FlaggedApprovalRequiresOverrideError as exc:
        return _error_response(
            status.HTTP_400_BAD_REQUEST, "FLAGGED_OVERRIDE_REQUIRED", str(exc)
        )

    return ApproveStatementResponseDTO(
        statement=StatementSummaryDTO.from_record(outcome["statement"]),
        committed_count=int(outcome["committed_count"]),
        rejected_count=int(outcome["rejected_count"]),
    )


@router.delete(
    "/statements/{statement_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    response_class=Response,
)
def delete_statement(
    statement_id: int,
    db: ExpenseTrackerDB = Depends(get_db),
) -> Response:
    """Delete an unapproved staged statement and its staging rows."""
    try:
        db.delete_unapproved_statement(statement_id)
    except StatementNotFoundError as exc:
        return _error_response(
            status.HTTP_404_NOT_FOUND, "STATEMENT_NOT_FOUND", str(exc)
        )
    except StatementAlreadyApprovedError as exc:
        return _error_response(
            status.HTTP_409_CONFLICT, "STATEMENT_ALREADY_APPROVED", str(exc)
        )
    return Response(status_code=status.HTTP_204_NO_CONTENT)
