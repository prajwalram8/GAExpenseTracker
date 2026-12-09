"""Stage 5: Deterministic statement reconciliation, running-balance, and sanity verification gate."""

from __future__ import annotations

from decimal import Decimal

from parser.models import ParsedStatement, ValidationIssue, ValidationReport


def validate_statement(parsed: ParsedStatement) -> ValidationReport:
    """Verify statement-level math, row-by-row running balances, and data sanity.

    Supports both:
    - Checking accounts: opening + total_credits - total_debits == closing
    - Credit cards:      opening + total_debits - total_credits == closing

    All arithmetic uses exact decimal.Decimal with 0.00 tolerance.
    """
    metadata = parsed.metadata
    transactions = parsed.transactions
    issues: list[ValidationIssue] = []

    is_credit_card = metadata.statement_type == "credit_card"
    zero = Decimal("0.00")
    total_credits = sum((txn.credit for txn in transactions), zero)
    total_debits = sum((txn.debit for txn in transactions), zero)

    if is_credit_card:
        computed_closing = metadata.opening_balance + total_debits - total_credits
    else:
        computed_closing = metadata.opening_balance + total_credits - total_debits

    statement_reconciliation_passed = computed_closing == metadata.closing_balance
    if not statement_reconciliation_passed:
        diff = metadata.closing_balance - computed_closing
        formula_desc = (
            f"opening ({metadata.opening_balance}) + debits ({total_debits}) "
            f"- credits ({total_credits})"
            if is_credit_card
            else f"opening ({metadata.opening_balance}) + credits ({total_credits}) "
            f"- debits ({total_debits})"
        )
        issues.append(
            ValidationIssue(
                code="STATEMENT_RECONCILIATION_MISMATCH",
                severity="ERROR",
                message=(
                    f"Statement reconciliation failed: {formula_desc} "
                    f"= {computed_closing}, expected closing {metadata.closing_balance} "
                    f"(difference: {diff})."
                ),
                expected_value=str(computed_closing),
                actual_value=str(metadata.closing_balance),
            )
        )

    running_balance_checked = any(
        txn.running_balance is not None for txn in transactions
    )
    running_balance_passed = True

    cumulative_expected = metadata.opening_balance
    prev_anchor = metadata.opening_balance

    for idx, txn in enumerate(transactions):
        # Sanity check 1: date inside statement period.
        # For dual-date statements (e.g., credit cards), a transaction belongs to the
        # billing cycle if either transaction_date or post_date falls within the period.
        txn_in_period = (
            metadata.period_start <= txn.transaction_date <= metadata.period_end
        )
        post_in_period = (
            txn.post_date is not None
            and metadata.period_start <= txn.post_date <= metadata.period_end
        )
        if not (txn_in_period or post_in_period):
            issues.append(
                ValidationIssue(
                    code="DATE_OUT_OF_PERIOD",
                    severity="ERROR",
                    message=(
                        f"Transaction date {txn.transaction_date} on row {txn.source_row_index} "
                        f"(page {txn.page_number}) is outside statement period "
                        f"[{metadata.period_start}, {metadata.period_end}]."
                    ),
                    page_number=txn.page_number,
                    source_row_index=txn.source_row_index,
                    expected_value=f"{metadata.period_start}..{metadata.period_end}",
                    actual_value=txn.transaction_date,
                )
            )

        # Sanity check 2: negative value inside Debit/Credit columns.
        if txn.debit < Decimal("0") or txn.credit < Decimal("0"):
            issues.append(
                ValidationIssue(
                    code="NEGATIVE_COLUMN_AMOUNT",
                    severity="ERROR",
                    message=(
                        f"Row {txn.source_row_index} (page {txn.page_number}) contains a "
                        f"negative debit ({txn.debit}) or credit ({txn.credit})."
                    ),
                    page_number=txn.page_number,
                    source_row_index=txn.source_row_index,
                    actual_value=f"debit={txn.debit}, credit={txn.credit}",
                )
            )

        # Sanity check 3: row has both Debit and Credit populated.
        if txn.debit > Decimal("0") and txn.credit > Decimal("0"):
            issues.append(
                ValidationIssue(
                    code="BOTH_DEBIT_AND_CREDIT",
                    severity="ERROR",
                    message=(
                        f"Row {txn.source_row_index} (page {txn.page_number}) has both "
                        f"debit ({txn.debit}) and credit ({txn.credit}) populated."
                    ),
                    page_number=txn.page_number,
                    source_row_index=txn.source_row_index,
                    actual_value=f"debit={txn.debit}, credit={txn.credit}",
                )
            )

        # Row-by-row running balance check.
        row_delta = (
            (txn.debit - txn.credit) if is_credit_card else (txn.credit - txn.debit)
        )
        cumulative_expected = cumulative_expected + row_delta
        step_expected = prev_anchor + row_delta

        if txn.running_balance is not None:
            if (
                txn.running_balance != cumulative_expected
                and txn.running_balance != step_expected
            ):
                running_balance_passed = False
                row_diff = txn.running_balance - step_expected
                issues.append(
                    ValidationIssue(
                        code="RUNNING_BALANCE_MISMATCH",
                        severity="ERROR",
                        message=(
                            f"Running balance mismatch at row {txn.source_row_index} "
                            f"(page {txn.page_number}): expected {step_expected}, "
                            f"found {txn.running_balance} (difference: {row_diff})."
                        ),
                        page_number=txn.page_number,
                        source_row_index=txn.source_row_index,
                        expected_value=str(step_expected),
                        actual_value=str(txn.running_balance),
                    )
                )
            prev_anchor = txn.running_balance
        else:
            prev_anchor = step_expected

        # Sanity check 4: Suspected phantom page-break duplicate causing reconciliation mismatch.
        if not statement_reconciliation_passed and idx > 0:
            prev_txn = transactions[idx - 1]
            excess = computed_closing - metadata.closing_balance
            if (
                txn.page_number == prev_txn.page_number + 1
                and txn.transaction_date == prev_txn.transaction_date
                and txn.debit == prev_txn.debit
                and txn.credit == prev_txn.credit
                and txn.description.lower() == prev_txn.description.lower()
                and row_delta != Decimal("0.00")
                and excess == row_delta
            ):
                issues.append(
                    ValidationIssue(
                        code="PAGE_BREAK_DUPLICATE_SUSPECTED",
                        severity="ERROR",
                        message=(
                            f"Row {txn.source_row_index} (page {txn.page_number}) repeats "
                            f"row {prev_txn.source_row_index} (page {prev_txn.page_number}) "
                            f"across a page break and accounts for the exact reconciliation "
                            f"discrepancy ({row_delta})."
                        ),
                        page_number=txn.page_number,
                        source_row_index=txn.source_row_index,
                        expected_value=str(metadata.closing_balance),
                        actual_value=str(computed_closing),
                    )
                )

    has_errors = any(issue.severity == "ERROR" for issue in issues)
    status = "FLAGGED" if has_errors else "PASSED"

    return ValidationReport(
        status=status,
        opening_balance=metadata.opening_balance,
        closing_balance=metadata.closing_balance,
        total_credits=total_credits,
        total_debits=total_debits,
        computed_closing_balance=computed_closing,
        statement_reconciliation_passed=statement_reconciliation_passed,
        running_balance_checked=running_balance_checked,
        running_balance_passed=running_balance_passed,
        issues=issues,
    )
