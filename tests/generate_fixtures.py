"""Synthetic PDF bank statement fixture generator using reportlab and pikepdf.

Generates deterministic, privacy-safe test statements under tests/fixtures/:
  1. clean_statement.pdf         - 2-page checking statement with wrapped descriptions & exact running balances
  2. encrypted_statement.pdf     - Same layout, password-protected with "test1234"
  3. corrupted_balance.pdf       - Deliberate 10.00 running-balance mismatch on row 4
  4. scanned_statement.pdf       - Image/vector-only PDF with zero extractable text layer
  5. signed_amount_statement.pdf - Single signed Amount column layout
  6. credit_card_statement.pdf   - 2-page credit card statement (dual dates, Dec->Jan rollover, polarity, no balance col)
  7. indian_statement.pdf        - Checking statement with Indian comma grouping (1,23,456.78) & 2-digit years
  8. european_statement.pdf      - Checking statement with European number formatting (1.234,56)
"""

from __future__ import annotations

import io
from dataclasses import dataclass
from decimal import Decimal
from pathlib import Path

import pikepdf
from reportlab.lib.pagesizes import A4, letter
from reportlab.pdfgen import canvas

DEFAULT_FIXTURES_DIR = Path(__file__).parent / "fixtures"
ENCRYPTED_FIXTURE_PASSWORD = "test1234"


@dataclass(frozen=True)
class SyntheticRow:
    page: int
    date_str: str
    description_lines: tuple[str, ...]
    debit: Decimal
    credit: Decimal


STANDARD_OPENING_BALANCE = Decimal("2500.00")

STANDARD_ROWS: tuple[SyntheticRow, ...] = (
    SyntheticRow(
        page=1,
        date_str="2026-01-02",
        description_lines=(
            "Direct Deposit - Acme Payroll",
            "Ref: PAY-20260102-001 Direct Credit",
        ),
        debit=Decimal("0.00"),
        credit=Decimal("3200.00"),
    ),
    SyntheticRow(
        page=1,
        date_str="2026-01-04",
        description_lines=(
            "Whole Foods Market #104",
            "Organic Groceries & Household Supplies",
            "Card Ending 4821 POS Purchase",
        ),
        debit=Decimal("142.85"),
        credit=Decimal("0.00"),
    ),
    SyntheticRow(
        page=1,
        date_str="2026-01-07",
        description_lines=("City Power & Light Utility",),
        debit=Decimal("98.40"),
        credit=Decimal("0.00"),
    ),
    SyntheticRow(
        page=1,
        date_str="2026-01-10",
        description_lines=(
            "Cloud Hosting Services Inc.",
            "Monthly Compute & Storage Plan",
        ),
        debit=Decimal("45.00"),
        credit=Decimal("0.00"),
    ),
    SyntheticRow(
        page=1,
        date_str="2026-01-13",
        description_lines=("Corner Coffee Roasters",),
        debit=Decimal("12.50"),
        credit=Decimal("0.00"),
    ),
    SyntheticRow(
        page=1,
        date_str="2026-01-16",
        description_lines=("Transfer from Savings Account",),
        debit=Decimal("0.00"),
        credit=Decimal("500.00"),
    ),
    SyntheticRow(
        page=2,
        date_str="2026-01-19",
        description_lines=(
            "Metro Transit Monthly Pass",
            "Auto-Renew Commuter Subscription",
        ),
        debit=Decimal("127.00"),
        credit=Decimal("0.00"),
    ),
    SyntheticRow(
        page=2,
        date_str="2026-01-22",
        description_lines=("Fresh Direct Pharmacy",),
        debit=Decimal("34.60"),
        credit=Decimal("0.00"),
    ),
    SyntheticRow(
        page=2,
        date_str="2026-01-26",
        description_lines=(
            "Client Invoice #8841 Wire",
            "Consulting Retainer Settlement",
        ),
        debit=Decimal("0.00"),
        credit=Decimal("850.00"),
    ),
    SyntheticRow(
        page=2,
        date_str="2026-01-29",
        description_lines=("Downtown Bistro & Grill",),
        debit=Decimal("76.25"),
        credit=Decimal("0.00"),
    ),
)


def _fmt_money(amount: Decimal) -> str:
    return f"{amount:,.2f}"


def _fmt_indian(amount: Decimal) -> str:
    """Format a Decimal using Indian grouping (e.g., 1,23,456.78)."""
    sign = "-" if amount < 0 else ""
    s = f"{abs(amount):.2f}"
    whole, frac = s.split(".")
    if len(whole) <= 3:
        return f"{sign}{whole}.{frac}"
    last3 = whole[-3:]
    rest = whole[:-3]
    groups: list[str] = []
    while len(rest) > 2:
        groups.append(rest[-2:])
        rest = rest[:-2]
    if rest:
        groups.append(rest)
    groups.reverse()
    return f"{sign}{','.join(groups)},{last3}.{frac}"


def _fmt_european(amount: Decimal) -> str:
    """Format a Decimal using European separators (e.g., 1.234,56)."""
    us = f"{amount:,.2f}"
    return us.replace(",", "_").replace(".", ",").replace("_", ".")


def _draw_footer(c: canvas.Canvas, page_num: int, total_pages: int) -> None:
    c.setFont("Helvetica", 8)
    c.drawString(45, 34, "Confidential - This is a computer-generated statement.")
    c.drawRightString(565, 34, f"Page {page_num} of {total_pages}")


def _draw_table_header(c: canvas.Canvas, y: int, *, single_amount: bool = False) -> None:
    c.setFont("Helvetica-Bold", 9)
    c.drawString(45, y, "Date")
    c.drawString(120, y, "Description")
    if single_amount:
        c.drawRightString(475, y, "Amount")
        c.drawRightString(565, y, "Balance")
    else:
        c.drawRightString(405, y, "Debit")
        c.drawRightString(485, y, "Credit")
        c.drawRightString(565, y, "Balance")
    c.line(45, y - 4, 565, y - 4)


def build_standard_statement_bytes(
    *,
    corrupt_row_index: int | None = None,
    corrupt_delta: Decimal = Decimal("-10.00"),
    bank_name: str = "Acme Synthetic Bank",
    inject_carryover_duplicate: bool = False,
) -> bytes:
    """Render a realistic 2-page synthetic statement PDF with separate Debit/Credit columns."""
    running = STANDARD_OPENING_BALANCE
    computed_balances: list[Decimal] = []
    for idx, row in enumerate(STANDARD_ROWS, start=1):
        running = running + row.credit - row.debit
        if corrupt_row_index is not None and idx == corrupt_row_index:
            running = running + corrupt_delta
        computed_balances.append(running)

    closing_balance = computed_balances[-1]

    buf = io.BytesIO()
    c = canvas.Canvas(buf, pagesize=letter)
    total_pages = 2

    # --- Page 1 header & metadata ---
    c.setFont("Helvetica-Bold", 14)
    c.drawString(45, 755, bank_name)
    c.setFont("Helvetica", 10)
    c.drawString(45, 738, "Monthly Checking Account Statement")

    c.setFont("Helvetica", 9)
    c.drawString(45, 712, "Account Number: ****4821")
    c.drawString(45, 698, "Currency: USD")
    c.drawString(45, 684, "Statement Period: 2026-01-01 to 2026-01-31")

    c.drawString(340, 712, f"Opening Balance: {_fmt_money(STANDARD_OPENING_BALANCE)}")
    c.drawString(340, 698, f"Closing Balance: {_fmt_money(closing_balance)}")

    y = 650
    _draw_table_header(c, y)
    y -= 20

    current_page = 1
    last_page1_row: tuple[SyntheticRow, Decimal] | None = None

    for idx, (row, bal) in enumerate(zip(STANDARD_ROWS, computed_balances), start=1):
        if row.page != current_page:
            _draw_footer(c, current_page, total_pages)
            c.showPage()
            current_page = row.page

            # Repeating page header on Page 2
            c.setFont("Helvetica-Bold", 11)
            c.drawString(45, 758, f"{bank_name} - Statement Continuation")
            c.setFont("Helvetica", 9)
            c.drawString(45, 742, "Account Number: ****4821 | Period: 2026-01-01 to 2026-01-31")
            y = 710
            _draw_table_header(c, y)
            y -= 20

            # Optional phantom carry-over duplicate of Page 1's final row
            if inject_carryover_duplicate and last_page1_row is not None:
                dup_row, dup_bal = last_page1_row
                c.setFont("Helvetica", 9)
                c.drawString(45, y, dup_row.date_str)
                c.drawString(120, y, dup_row.description_lines[0])
                if dup_row.debit > Decimal("0.00"):
                    c.drawRightString(405, y, _fmt_money(dup_row.debit))
                if dup_row.credit > Decimal("0.00"):
                    c.drawRightString(485, y, _fmt_money(dup_row.credit))
                c.drawRightString(565, y, _fmt_money(dup_bal))
                y -= 20

        c.setFont("Helvetica", 9)
        c.drawString(45, y, row.date_str)
        c.drawString(120, y, row.description_lines[0])
        if row.debit > Decimal("0.00"):
            c.drawRightString(405, y, _fmt_money(row.debit))
        if row.credit > Decimal("0.00"):
            c.drawRightString(485, y, _fmt_money(row.credit))
        c.drawRightString(565, y, _fmt_money(bal))
        y -= 14

        for cont_line in row.description_lines[1:]:
            c.drawString(120, y, cont_line)
            y -= 13

        y -= 6
        if row.page == 1:
            last_page1_row = (row, bal)

    c.line(45, y + 2, 565, y + 2)
    c.setFont("Helvetica-Bold", 9)
    c.drawString(120, y - 12, "Closing Balance")
    c.drawRightString(565, y - 12, _fmt_money(closing_balance))

    _draw_footer(c, current_page, total_pages)
    c.save()
    return buf.getvalue()


def build_encrypted_statement_bytes(password: str = ENCRYPTED_FIXTURE_PASSWORD) -> bytes:
    """Encrypt the standard clean statement in-memory with pikepdf AES-256."""
    clean_bytes = build_standard_statement_bytes()
    out_buf = io.BytesIO()
    with pikepdf.open(io.BytesIO(clean_bytes)) as pdf:
        pdf.save(
            out_buf,
            encryption=pikepdf.Encryption(
                user=password,
                owner=f"owner-{password}",
                R=6,
            ),
        )
    return out_buf.getvalue()


def build_scanned_pdf_bytes() -> bytes:
    """Create a blank/vector-only PDF with zero extractable text layer."""
    buf = io.BytesIO()
    c = canvas.Canvas(buf, pagesize=letter)
    c.rect(50, 50, 500, 680, stroke=1, fill=0)
    c.line(50, 650, 550, 650)
    c.save()
    return buf.getvalue()


def build_signed_amount_statement_bytes() -> bytes:
    """Render a 1-page statement using a single signed Amount column."""
    opening = Decimal("1000.00")
    entries = (
        ("02 Jan 2026", ("Payroll Bonus", "Quarterly Payout"), "+500.00", Decimal("1500.00")),
        ("05/01/2026", ("Online Bookstore",), "-42.50", Decimal("1457.50")),
        ("08-Jan-2026", ("Utility Auto-Pay", "Electric Bill"), "(85.25)", Decimal("1372.25")),
        ("2026-01-12", ("Cashback Reward",), "15.00 CR", Decimal("1387.25")),
        ("2026-01-15", ("ATM Cash Withdrawal",), "60.00 DR", Decimal("1327.25")),
    )
    closing = Decimal("1327.25")

    buf = io.BytesIO()
    c = canvas.Canvas(buf, pagesize=letter)
    c.setFont("Helvetica-Bold", 14)
    c.drawString(45, 755, "Single Column Synthetic Bank")
    c.setFont("Helvetica", 9)
    c.drawString(45, 728, "Account Number: ****9012")
    c.drawString(45, 714, "Currency: USD")
    c.drawString(45, 700, "Statement Period: 2026-01-01 to 2026-01-31")
    c.drawString(340, 728, f"Opening Balance: {_fmt_money(opening)}")
    c.drawString(340, 714, f"Closing Balance: {_fmt_money(closing)}")

    y = 665
    _draw_table_header(c, y, single_amount=True)
    y -= 20

    c.setFont("Helvetica", 9)
    for date_str, desc_lines, amt_str, bal in entries:
        c.drawString(45, y, date_str)
        c.drawString(120, y, desc_lines[0])
        c.drawRightString(475, y, amt_str)
        c.drawRightString(565, y, _fmt_money(bal))
        y -= 14
        for extra in desc_lines[1:]:
            c.drawString(120, y, extra)
            y -= 13
        y -= 6

    _draw_footer(c, 1, 1)
    c.save()
    return buf.getvalue()


def build_credit_card_statement_bytes(
    *,
    inject_page_break_duplicate: bool = False,
) -> bytes:
    """Render a 2-page credit card statement with dual dates, year-less Dec->Jan rollover,
    positive purchases / CR payments, reference numbers, and no running balance column."""
    opening = Decimal("1500.00")
    closing = Decimal("2554.50")  # 1500.00 + 2129.50 (debits) - 1075.00 (credits)

    # (page, txn_date, post_date, desc_lines, ref, amount_str)
    rows = (
        (1, "20 Dec", "21 Dec", ("Carrefour Hypermarket Dubai", "Grocery & Home"), "REF1001", "245.50"),
        (1, "26 Dec", "27 Dec", ("Emirates Airlines Web", "Flight Ticket DXB-BOM"), "REF1002", "1,420.00"),
        (1, "29 Dec", "30 Dec", ("Online Payment Thank You",), "PAY9901", "1,000.00 CR"),
        (1, "31 Dec", "02 Jan", ("Dubai Metro RTA Top-Up",), "REF1003", "89.25"),
        (2, "04 Jan", "05 Jan", ("Amazon AE Marketplace", "Electronics Accessory"), "REF1004", "310.00"),
        (2, "08 Jan", "09 Jan", ("Merchant Refund - TechStore",), "CRN2001", "-75.00"),
        (2, "12 Jan", "13 Jan", ("Specialty Coffee Bar",), "REF1005", "64.75"),
    )

    def _draw_cc_header(c: canvas.Canvas, y_pos: int) -> None:
        c.setFont("Helvetica-Bold", 9)
        c.drawString(45, y_pos, "Txn Date")
        c.drawString(105, y_pos, "Post Date")
        c.drawString(170, y_pos, "Description")
        c.drawString(395, y_pos, "Ref No")
        c.drawRightString(565, y_pos, "Amount AED")
        c.line(45, y_pos - 4, 565, y_pos - 4)

    buf = io.BytesIO()
    c = canvas.Canvas(buf, pagesize=letter)

    c.setFont("Helvetica-Bold", 14)
    c.drawString(45, 755, "Gulf Synthetic Credit Card")
    c.setFont("Helvetica", 9)
    c.drawString(45, 728, "Card Number: ****7744")
    c.drawString(45, 714, "Currency: AED")
    c.drawString(45, 700, "Billing Period: 15 Dec 2025 to 14 Jan 2026")
    c.drawString(340, 728, f"Previous Balance: {_fmt_money(opening)}")
    c.drawString(340, 714, f"New Balance: {_fmt_money(closing)}")

    y = 665
    _draw_cc_header(c, y)
    y -= 20

    current_page = 1
    last_page1_entry = rows[3]

    for page_num, t_date, p_date, desc_lines, ref, amt_str in rows:
        if page_num != current_page:
            _draw_footer(c, current_page, 2)
            c.showPage()
            current_page = page_num
            c.setFont("Helvetica-Bold", 11)
            c.drawString(45, 758, "Gulf Synthetic Credit Card - Continuation")
            y = 710
            _draw_cc_header(c, y)
            y -= 20

            if inject_page_break_duplicate:
                _, dt_t, dt_p, dt_desc, dt_ref, dt_amt = last_page1_entry
                c.setFont("Helvetica", 9)
                c.drawString(45, y, dt_t)
                c.drawString(105, y, dt_p)
                c.drawString(170, y, dt_desc[0])
                c.drawString(395, y, dt_ref)
                c.drawRightString(565, y, dt_amt)
                y -= 20

        c.setFont("Helvetica", 9)
        c.drawString(45, y, t_date)
        c.drawString(105, y, p_date)
        c.drawString(170, y, desc_lines[0])
        c.drawString(395, y, ref)
        c.drawRightString(565, y, amt_str)
        y -= 14
        for extra in desc_lines[1:]:
            c.drawString(170, y, extra)
            y -= 13
        y -= 6

    _draw_footer(c, current_page, 2)
    c.save()
    return buf.getvalue()


def build_indian_statement_bytes() -> bytes:
    """Render a 1-page checking statement using Indian lakh/crore comma grouping and DD/MM/YY dates."""
    opening = Decimal("250000.00")
    entries = (
        ("03/01/26", "NEFT Salary Credit", Decimal("0.00"), Decimal("123456.78")),
        ("09/01/26", "Apartment Maintenance Transfer", Decimal("12500.50"), Decimal("0.00")),
        ("18/01/26", "Mutual Fund SIP Auto-Debit", Decimal("100000.00"), Decimal("0.00")),
    )
    running = opening
    rendered = []
    for dt, desc, deb, cred in entries:
        running = running + cred - deb
        rendered.append((dt, desc, deb, cred, running))
    closing = running

    buf = io.BytesIO()
    c = canvas.Canvas(buf, pagesize=letter)
    c.setFont("Helvetica-Bold", 14)
    c.drawString(45, 755, "Mumbai Synthetic Bank")
    c.setFont("Helvetica", 9)
    c.drawString(45, 728, "Account Number: ****3310")
    c.drawString(45, 714, "Currency: INR")
    c.drawString(45, 700, "Statement Period: 01/01/26 to 31/01/26")
    c.drawString(340, 728, f"Opening Balance: {_fmt_indian(opening)}")
    c.drawString(340, 714, f"Closing Balance: {_fmt_indian(closing)}")

    y = 665
    _draw_table_header(c, y)
    y -= 20

    c.setFont("Helvetica", 9)
    for dt, desc, deb, cred, bal in rendered:
        c.drawString(45, y, dt)
        c.drawString(120, y, desc)
        if deb > 0:
            c.drawRightString(405, y, _fmt_indian(deb))
        if cred > 0:
            c.drawRightString(485, y, _fmt_indian(cred))
        c.drawRightString(565, y, _fmt_indian(bal))
        y -= 18

    _draw_footer(c, 1, 1)
    c.save()
    return buf.getvalue()


def build_european_statement_bytes() -> bytes:
    """Render a 1-page checking statement using European dot-thousands and comma-decimal formatting."""
    opening = Decimal("1250.00")
    entries = (
        ("04.01.2026", "Gehalt Ueberweisung", Decimal("0.00"), Decimal("2345.67")),
        ("11.01.2026", "Supermarkt Berlin", Decimal("45.67"), Decimal("0.00")),
        ("20.01.2026", "Miete Wohnung", Decimal("1150.00"), Decimal("0.00")),
    )
    running = opening
    rendered = []
    for dt, desc, deb, cred in entries:
        running = running + cred - deb
        rendered.append((dt, desc, deb, cred, running))
    closing = running

    buf = io.BytesIO()
    c = canvas.Canvas(buf, pagesize=letter)
    c.setFont("Helvetica-Bold", 14)
    c.drawString(45, 755, "Euro Synthetic Bank")
    c.setFont("Helvetica", 9)
    c.drawString(45, 728, "Account Number: ****6622")
    c.drawString(45, 714, "Currency: EUR")
    c.drawString(45, 700, "Statement Period: 01.01.2026 to 31.01.2026")
    c.drawString(340, 728, f"Opening Balance: {_fmt_european(opening)}")
    c.drawString(340, 714, f"Closing Balance: {_fmt_european(closing)}")

    y = 665
    _draw_table_header(c, y)
    y -= 20

    c.setFont("Helvetica", 9)
    for dt, desc, deb, cred, bal in rendered:
        c.drawString(45, y, dt)
        c.drawString(120, y, desc)
        if deb > 0:
            c.drawRightString(405, y, _fmt_european(deb))
        if cred > 0:
            c.drawRightString(485, y, _fmt_european(cred))
        c.drawRightString(565, y, _fmt_european(bal))
        y -= 18

    _draw_footer(c, 1, 1)
    c.save()
    return buf.getvalue()


def build_cbd_synthetic_bytes() -> bytes:
    """Synthetic A4 Commercial Bank of Dubai credit card statement (100% fake data)."""
    buf = io.BytesIO()
    c = canvas.Canvas(buf, pagesize=A4)  # 595 x 842
    h = A4[1]

    def y_from_top(top: int) -> int:
        return int(h - top)

    c.setFont("Helvetica-Bold", 10)
    c.drawString(448, y_from_top(71), "Statement of Account Credit Card")
    c.setFont("Helvetica", 9)
    c.drawString(260, y_from_top(95), "Card Number 400011******9999")
    c.drawString(260, y_from_top(131), "Statement Date 12-01-2026")
    c.drawString(392, y_from_top(143), "From: 2025-12-13")
    c.drawString(399, y_from_top(152), "To: 2026-01-12")
    c.drawString(45, y_from_top(140), "MS JANE DOE")

    c.setFont("Helvetica-Bold", 8)
    c.drawString(37, y_from_top(347), "Summary (in AED)")
    c.drawString(80, y_from_top(380), "Opening Balance")
    c.drawString(183, y_from_top(380), "Payments Received / Other Credits (-)")
    c.drawString(325, y_from_top(380), "New Purchases / Cash / Debits (+)")
    c.drawString(474, y_from_top(380), "Total Outstanding Balance")
    # Opening 1,000.00 + Debits (350.25 + 120.00 + 80.00 = 550.25) - Credits (1,000.00) = 550.25
    c.setFont("Helvetica", 9)
    c.drawString(92, y_from_top(402), "1,000.00")
    c.drawString(228, y_from_top(402), "1,000.00")
    c.drawString(364, y_from_top(402), "550.25")
    c.drawString(500, y_from_top(402), "550.25")

    c.setFont("Helvetica-Bold", 8)
    c.drawString(53, y_from_top(441), "Transaction Date")
    c.drawString(140, y_from_top(441), "Posting Date")
    c.drawString(314, y_from_top(441), "Transaction Description")
    c.drawString(517, y_from_top(441), "Amount in AED")

    c.setFont("Helvetica", 8)
    c.drawString(275, y_from_top(455), "400011******9999 -JANE DOE")
    rows = [
        (470, "15-12-2025", "16-12-2025", "SYNTHETIC GROCERY DUBAI AE", "350.25"),
        (485, "22-12-2025", "22-12-2025", "PAYMENT RECEIVED SWIFT", "1,000.00 CR"),
        (500, "04-01-2026", "05-01-2026", "SYNTHETIC CINEMA DUBAI AE", "120.00"),
        (786, "11-01-2026", "11-01-2026", "BOTTOM PAGE TEST CHARGE", "80.00"),
    ]
    for top, td, pd, desc, amt in rows:
        c.drawString(60, y_from_top(top), td)
        c.drawString(141, y_from_top(top), pd)
        c.drawString(207, y_from_top(top), desc)
        c.drawString(535, y_from_top(top), amt)

    c.setFont("Helvetica", 7)
    c.drawString(37, y_from_top(804), "Commercial Bank of Dubai PSC, Dubai, UAE. Website: www.cbd.ae")

    # Page 2: END OF STATEMENT
    c.showPage()
    c.setFont("Helvetica-Bold", 8)
    c.drawString(53, y_from_top(70), "Transaction Date")
    c.drawString(140, y_from_top(70), "Posting Date")
    c.drawString(314, y_from_top(70), "Transaction Description")
    c.drawString(517, y_from_top(70), "Amount in AED")
    c.setFont("Helvetica-Bold", 8)
    c.drawString(316, y_from_top(100), "END OF STATEMENT*******")
    c.drawString(37, y_from_top(804), "Commercial Bank of Dubai PSC, Website: www.cbd.ae")

    c.save()
    return buf.getvalue()


def build_enbd_synthetic_bytes() -> bytes:
    """Synthetic A4 Emirates NBD credit card statement with FX sub-line and IPP Total Payment Due."""
    buf = io.BytesIO()
    c = canvas.Canvas(buf, pagesize=A4)
    h = A4[1]

    def y_from_top(top: int) -> int:
        return int(h - top)

    c.setFont("Helvetica-Bold", 12)
    c.drawString(28, y_from_top(102), "Credit Card Statement")
    c.setFont("Helvetica", 8)
    c.drawString(396, y_from_top(131), "Card Number: 4000 XXXX XXXX 2222")
    c.drawString(478, y_from_top(161), "21-Feb-26 to 20-Mar-26")
    c.drawString(396, y_from_top(166), "Statement Period:")

    c.setFont("Helvetica-Bold", 8)
    c.drawString(44, y_from_top(374), "Transaction Date")
    c.drawString(138, y_from_top(374), "Posting Date")
    c.drawString(320, y_from_top(374), "Description")
    c.drawString(508, y_from_top(374), "Amount")

    c.setFont("Helvetica", 8)
    c.drawString(218, y_from_top(387), "Primary Card Number")
    c.drawString(218, y_from_top(399), "JANE DOE: 4000 XXXX XXXX 2222")

    # Opening 900.00 + (39.75 + 110.25) - 900.00CR = 150.00 Total Payment Due (IPP inflates Current Balance to 1050.00)
    c.drawString(53, y_from_top(420), "26/02/2026")
    c.drawString(140, y_from_top(420), "28/02/2026")
    c.drawString(203, y_from_top(420), "CLOUD SERVICE IRL")
    c.drawString(383, y_from_top(420), "10.49 USD")
    c.drawString(524, y_from_top(420), "39.75")
    c.drawString(203, y_from_top(431), "(1 AED USD 0.2639)")

    c.drawString(53, y_from_top(445), "05/03/2026")
    c.drawString(140, y_from_top(445), "07/03/2026")
    c.drawString(203, y_from_top(445), "SYNTHETIC TELECOM DUBAI ARE")
    c.drawString(519, y_from_top(445), "110.25")

    c.drawString(53, y_from_top(460), "15/03/2026")
    c.drawString(140, y_from_top(460), "15/03/2026")
    c.drawString(203, y_from_top(460), "Full balance IPP")
    c.drawString(510, y_from_top(460), "900.00CR")

    c.setFont("Helvetica-Bold", 10)
    c.drawString(29, y_from_top(551), "STATEMENT SUMMARY")
    c.setFont("Helvetica", 7)
    c.drawString(44, y_from_top(598), "Previous Statement Purchase / Cash Interest/Other Payments/Credits (AED) Total Payment Due (AED) Current Balance (AED)")
    c.setFont("Helvetica", 8)
    c.drawString(59, y_from_top(626), "900.00")
    c.drawString(149, y_from_top(626), "150.00")
    c.drawString(244, y_from_top(626), "0.00")
    c.drawString(329, y_from_top(626), "900.00")
    c.drawString(419, y_from_top(626), "150.00")
    c.drawString(509, y_from_top(626), "1,050.00")

    c.setFont("Helvetica", 7)
    c.drawString(181, y_from_top(789), "Emirates NBD Bank (P.J.S.C.) is licensed by the Central Bank of the UAE")
    c.save()
    return buf.getvalue()


def build_fab_synthetic_bytes() -> bytes:
    """Synthetic 3-page FAB credit card statement (Page 2 remittance skipped, Page 3 continues, EB BOOKING memo)."""
    buf = io.BytesIO()
    c = canvas.Canvas(buf, pagesize=A4)
    h = A4[1]

    def y_from_top(top: int) -> int:
        return int(h - top)

    # Page 1
    c.setFont("Helvetica", 8)
    c.drawString(307, y_from_top(122), "Main Card Product")
    c.drawString(408, y_from_top(122), "Statement Date")
    c.drawString(485, y_from_top(122), "Payment Due Date")
    c.drawString(295, y_from_top(141), "CASHBACK CARD")
    c.drawString(401, y_from_top(141), "01-05-2026")
    c.drawString(495, y_from_top(141), "26-05-2026")
    c.drawString(295, y_from_top(180), "5400 12** **** 3333")

    # Opening 500.00 + (200.00 + 600.00 + 50.00) - (500.00 + 600.00) = 250.00 (EB BOOKING 600.00 memo excluded!)
    c.drawString(44, y_from_top(225), "Previous Balance Purchases/Debits Cash Advances Finance Charges Payments/Credits Total Payment Due")
    c.drawString(83, y_from_top(242), "500.00")
    c.drawString(157, y_from_top(242), "850.00")
    c.drawString(254, y_from_top(242), "0.00")
    c.drawString(343, y_from_top(242), "0.00")
    c.drawString(422, y_from_top(242), "1,100.00")
    c.drawString(523, y_from_top(242), "250.00")
    c.drawString(194, y_from_top(274), "www.bankfab.com. VAT and T&Cs apply.")

    c.drawString(454, y_from_top(310), "UAE Dirham Amount")
    c.drawString(38, y_from_top(317), "Transaction")
    c.drawString(96, y_from_top(317), "Posting")
    c.drawString(176, y_from_top(327), "Transaction Details")
    c.drawString(50, y_from_top(331), "Date")
    c.drawString(100, y_from_top(331), "Date")
    c.drawString(359, y_from_top(331), "Amount")
    c.drawString(439, y_from_top(331), "Debit")
    c.drawString(516, y_from_top(331), "Credit")

    # Page 1 transactions
    c.drawString(41, y_from_top(345), "05-04-2026")
    c.drawString(89, y_from_top(345), "06-04-2026")
    c.drawString(134, y_from_top(345), "SYNTHETIC ONLINE SHOP")
    c.drawString(341, y_from_top(345), "AED 600.00")
    c.drawString(460, y_from_top(345), "600.00")

    c.drawString(41, y_from_top(360), "08-04-2026")
    c.drawString(89, y_from_top(360), "08-04-2026")
    c.drawString(134, y_from_top(360), "00001-0 % EPP CR Adjustment")
    c.drawString(341, y_from_top(360), "AED 600.00")
    c.drawString(536, y_from_top(360), "600.00")

    c.drawString(41, y_from_top(375), "08-04-2026")
    c.drawString(89, y_from_top(375), "08-04-2026")
    c.drawString(134, y_from_top(375), "EB BOOKING")
    c.drawString(341, y_from_top(375), "AED 600.00")
    c.drawString(460, y_from_top(375), "600.00")

    c.drawString(41, y_from_top(390), "15-04-2026")
    c.drawString(89, y_from_top(390), "15-04-2026")
    c.drawString(134, y_from_top(390), "PAYMENT RECEIVED THANK YOU")
    c.drawString(341, y_from_top(390), "AED 500.00")
    c.drawString(536, y_from_top(390), "500.00")
    c.drawString(134, y_from_top(402), "Payment of AED 500 received on")
    c.drawString(134, y_from_top(414), "15-04-2026 towards Principle AED 500.00")

    # Page 2: Remittance / T&C (must be skipped cleanly)
    c.showPage()
    c.setFont("Helvetica", 9)
    c.drawString(36, y_from_top(120), "Payment Remittance Instruction - First Abu Dhabi Bank")

    # Page 3: Continuation transactions + Total stop line
    c.showPage()
    c.setFont("Helvetica", 8)
    c.drawString(454, y_from_top(207), "UAE Dirham Amount")
    c.drawString(50, y_from_top(223), "Date")
    c.drawString(100, y_from_top(223), "Date")
    c.drawString(355, y_from_top(223), "Amount")
    c.drawString(440, y_from_top(223), "Debit")
    c.drawString(511, y_from_top(223), "Credit")

    c.drawString(41, y_from_top(245), "20-04-2026")
    c.drawString(89, y_from_top(245), "21-04-2026")
    c.drawString(134, y_from_top(245), "SYNTHETIC CAFE DUBAI")
    c.drawString(341, y_from_top(245), "AED 200.00")
    c.drawString(460, y_from_top(245), "200.00")

    c.drawString(41, y_from_top(260), "28-04-2026")
    c.drawString(89, y_from_top(260), "29-04-2026")
    c.drawString(134, y_from_top(260), "SYNTHETIC PHARMACY")
    c.drawString(341, y_from_top(260), "USD 13.61")
    c.drawString(460, y_from_top(260), "50.00")

    c.drawString(386, y_from_top(285), "Total")
    c.drawString(455, y_from_top(285), "1,450.00")
    c.drawString(530, y_from_top(285), "1,100.00")
    c.drawString(134, y_from_top(305), "0 FAB Rewards will expire by 20260601")

    c.save()
    return buf.getvalue()


def build_mashreq_synthetic_bytes() -> bytes:
    """Synthetic 3-page Mashreq credit card statement with year-less Dec->Jan rollover,
    trailing `-` credits, and duplicate loyalty points redemption recap."""
    buf = io.BytesIO()
    c = canvas.Canvas(buf, pagesize=A4)
    h = A4[1]

    def y_from_top(top: int) -> int:
        return int(h - top)

    # Page 1: Summary
    c.setFont("Helvetica-Bold", 11)
    c.drawString(284, y_from_top(69), "Cashback Credit Card")
    c.setFont("Helvetica", 8)
    c.drawString(284, y_from_top(123), "Card No 4600 XXXX XXXX 4444")
    c.drawString(284, y_from_top(143), "Total outstanding balance 775.00")
    c.drawString(286, y_from_top(202), "Statement date")
    c.drawString(385, y_from_top(201), "23/01/2026")

    # Previous 1,200.00 + (325.00 + 250.00) - (800.00 + 200.00) = 775.00
    c.drawString(286, y_from_top(295), "Previous balance")
    c.drawString(385, y_from_top(295), "1,200.00")
    c.drawString(290, y_from_top(421), "current balance")
    c.drawString(385, y_from_top(420), "775.00")
    c.drawString(285, y_from_top(456), "Mashreqbank PSC is regulated by the Central Bank of the UAE")

    # Page 2: Transactions
    c.showPage()
    c.setFont("Helvetica", 8)
    c.drawString(58, y_from_top(189), "Customer name JANE DOE Credit card number 4600 XXXX XXXX 4444")
    c.drawString(58, y_from_top(216), "transaction dateposting date")
    c.drawString(173, y_from_top(216), "description")
    c.drawString(309, y_from_top(216), "transaction reference")
    c.drawString(525, y_from_top(216), "AED amount")

    c.drawString(58, y_from_top(245), "28/12")
    c.drawString(115, y_from_top(245), "29/12")
    c.drawString(173, y_from_top(245), "synthetic utility dubai")
    c.drawString(309, y_from_top(245), "74000000000000000000001")
    c.drawString(540, y_from_top(245), "325.00")

    c.drawString(58, y_from_top(260), "05/01")
    c.drawString(115, y_from_top(260), "06/01")
    c.drawString(173, y_from_top(260), "synthetic market dubai")
    c.drawString(309, y_from_top(260), "74000000000000000000002")
    c.drawString(540, y_from_top(260), "250.00")

    c.drawString(58, y_from_top(275), "10/01")
    c.drawString(115, y_from_top(275), "10/01")
    c.drawString(173, y_from_top(275), "loyalty points redemption")
    c.drawString(309, y_from_top(275), "1500000001")
    c.drawString(540, y_from_top(275), "200.00")
    c.drawString(570, y_from_top(275), "-")

    c.drawString(173, y_from_top(290), "sub-total")
    c.drawString(540, y_from_top(290), "375.00")

    c.drawString(58, y_from_top(315), "12/01")
    c.drawString(115, y_from_top(315), "12/01")
    c.drawString(173, y_from_top(315), "inward payment thank you")
    c.drawString(309, y_from_top(315), "1500000002")
    c.drawString(540, y_from_top(315), "800.00")
    c.drawString(570, y_from_top(315), "-")

    # Duplicate Mashreq loyalty points redemption recap block
    c.drawString(58, y_from_top(340), "10/01")
    c.drawString(115, y_from_top(340), "10/01")
    c.drawString(173, y_from_top(340), "loyalty points redemption")
    c.drawString(309, y_from_top(340), "1500000001")
    c.drawString(540, y_from_top(340), "200.00")
    c.drawString(570, y_from_top(340), "-")
    c.drawString(173, y_from_top(355), "sub-total")
    c.drawString(540, y_from_top(355), "200.00")
    c.drawString(570, y_from_top(355), "-")

    c.drawString(46, y_from_top(734), "Visit mashreq.com/soc for schedule of charges.")

    # Page 3: Cashback summary (must be skipped cleanly)
    c.showPage()
    c.setFont("Helvetica", 8)
    c.drawString(124, y_from_top(225), "Category Total Amount Spent Cash Back Cash Back Earned")
    c.drawString(124, y_from_top(257), "Opening balance 0.00 50.00")

    c.save()
    return buf.getvalue()


def generate_all_fixtures(output_dir: Path = DEFAULT_FIXTURES_DIR) -> dict[str, Path]:
    """Write all synthetic test PDF fixtures to output_dir and return their paths."""
    output_dir.mkdir(parents=True, exist_ok=True)

    targets: dict[str, bytes] = {
        "clean_statement.pdf": build_standard_statement_bytes(),
        "encrypted_statement.pdf": build_encrypted_statement_bytes(
            ENCRYPTED_FIXTURE_PASSWORD
        ),
        "corrupted_balance.pdf": build_standard_statement_bytes(
            corrupt_row_index=4,
            corrupt_delta=Decimal("-10.00"),
        ),
        "scanned_statement.pdf": build_scanned_pdf_bytes(),
        "signed_amount_statement.pdf": build_signed_amount_statement_bytes(),
        "credit_card_statement.pdf": build_credit_card_statement_bytes(),
        "indian_statement.pdf": build_indian_statement_bytes(),
        "european_statement.pdf": build_european_statement_bytes(),
        "cbd_synthetic.pdf": build_cbd_synthetic_bytes(),
        "enbd_synthetic.pdf": build_enbd_synthetic_bytes(),
        "fab_synthetic.pdf": build_fab_synthetic_bytes(),
        "mashreq_synthetic.pdf": build_mashreq_synthetic_bytes(),
    }

    written: dict[str, Path] = {}
    for filename, payload in targets.items():
        path = output_dir / filename
        path.write_bytes(payload)
        written[filename] = path
    return written


if __name__ == "__main__":
    paths = generate_all_fixtures()
    for name, path in paths.items():
        print(f"Generated {name} -> {path}")
