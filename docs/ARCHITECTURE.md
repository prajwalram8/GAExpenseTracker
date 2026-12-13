# LedgerGate Architecture & How It Works

This document explains **what tools build each part of LedgerGate**, **how your PDF bank statements flow from upload to spending insights**, and **how the database keeps every cent/fil mathematically exact**.

---

## 1. Big-Picture Overview

LedgerGate is built as **three clean layers** inside **one single deployable application**:

```mermaid
flowchart TD
    User["Your Browser (Laptop or Phone)"] -->|"HTTPS / Static Assets + /api/*"| FastAPI["FastAPI Backend (src/api)"]

    subgraph SingleContainer["LedgerGate Application (Python 3.12 + Built React Static UI)"]
        FastAPI -->|Serves compiled HTML/CSS/JS| StaticUI["React + TypeScript UI (frontend/dist)"]
        FastAPI -->|"PDF upload & Staging"| Parser["6-Stage PDF Parser (src/parser)"]
        FastAPI -->|"Rules & Insights"| Categorizer["Categorizer & Analytics (src/categorizer)"]
        Parser -->|"Reads & Writes"| DB["SQLite Repository (src/parser/db.py)"]
        Categorizer -->|"Reads & Updates"| DB
    end

    DB <-->|"Online WAL Persistence"| File[("expenses.db (Integer Minor Units)")]
```

### Four Core Safety Rules Built Into the Design
1. **No Floating-Point Money Math:** Python never uses `float` for money; every calculation uses `decimal.Decimal`, and SQLite stores exact integers (`fils`/`cents`, e.g., `350.25 AED` is stored as `35025`).
2. **Mandatory Staging Gate:** Parsed PDFs **always** land in a temporary staging table (`staging_transactions`) first. Nothing ever touches your approved ledger (`transactions`) until the balance check passes and you click **Approve**.
3. **Full Line-Level Provenance:** Every single transaction keeps its `statement_id`, `page_number`, `source_row_index`, and exact `raw_text_line` from the original PDF so you can audit any number back to the page.
4. **In-Memory-Only PDF Passwords:** Locked bank statements are decrypted strictly in RAM using `pikepdf`. Passwords are never saved to SQLite, logs, or disk.

---

## 2. Tech Stack ("What Is Used to Build What")

| Component / Layer | Technology | What It Builds | Where It Lives |
| :--- | :--- | :--- | :--- |
| **PDF Decryption** | `pikepdf` | Unlocks password-protected bank PDFs strictly in memory (`BytesIO`) | [`src/parser/preflight.py`](../src/parser/preflight.py) |
| **PDF Text & Coordinates** | `pdfplumber` | Extracts words/lines with exact `(x, y)` page coordinates (no flaky OCR/LLM guessing) | [`src/parser/adapters/`](../src/parser/adapters/) |
| **Data Validation** | `pydantic` v2 | Enforces strict schemas, rejects floats, normalizes `YYYY-MM-DD` dates, validates API payloads | [`src/parser/models.py`](../src/parser/models.py), [`src/api/schemas.py`](../src/api/schemas.py) |
| **Financial Math** | Python `decimal.Decimal` | Zero-tolerance (`0.00`) balance reconciliation, MoM deltas, category shares, CSV export | [`src/parser/validator.py`](../src/parser/validator.py), [`src/categorizer/analytics.py`](../src/categorizer/analytics.py) |
| **Database** | `sqlite3` (WAL mode) | Single-file persistent storage with integer minor-unit columns and automatic migrations | [`src/parser/db.py`](../src/parser/db.py) |
| **Web API & Static Host** | `FastAPI` + `uvicorn` | JSON endpoints (`/api/*`), CSV export, OpenAPI validation, and static React serving in production | [`src/api/app.py`](../src/api/app.py), [`src/api/routes/`](../src/api/routes/) |
| **User Interface** | React 19 + TypeScript + Vite | 5 interactive tabs: Insights, Upload & Coverage, Staging Review, Approved Ledger, Rules | [`frontend/src/`](../frontend/src/) |
| **Styling & Charts** | Vanilla CSS + Custom SVG | Warm-paper ledger theme (`tokens.css` / `global.css`) + interactive SVG bar charts with zero external CDNs | [`frontend/src/styles/`](../frontend/src/styles/) |
| **Automated Tests** | `pytest` + `reportlab` + `httpx` | Generates synthetic PDFs on the fly (zero real bank PII) and tests parser, DB, API, and categorizer | [`tests/`](../tests/) |
| **Packaging & Edge Auth** | Docker + GitHub Actions + Watchtower + Cloudflare | Builds one container image, deploys on merge to `main`, and gates access via Cloudflare Zero Trust | [`Dockerfile`](../Dockerfile), [`docker-compose.yml`](../docker-compose.yml), [`.github/workflows/ci-cd.yml`](../.github/workflows/ci-cd.yml) |

> **Why Vite/Node runs in dev only:** During development, Vite (`:5173`) gives instant hot-reload while FastAPI (`:8000`) runs the API. In production (`Dockerfile`), Node compiles the React app once into static files (`frontend/dist/`), and **only Python + FastAPI runs on your VPS**.

---

## 3. How the App Works End-to-End

### The Statement-to-Insight Journey

```mermaid
sequenceDiagram
    actor You
    participant UI as "React UI (Upload & Staging)"
    participant API as "FastAPI Server (src/api)"
    participant Pipe as "6-Stage Parser (src/parser)"
    participant DB as "SQLite (staging -> transactions)"
    participant Cat as "Categorizer & Insights"

    You->>UI: Drop PDF statement(s)
    UI->>API: POST /api/statements/upload-batch (multipart PDF)
    API->>Pipe: Run Stages 1 to 6
    Pipe->>DB: Check SHA-256 duplicate + save to staging_transactions
    API-->>UI: Return PASSED or FLAGGED (or PASSWORD_REQUIRED)

    Note over You,UI: If locked, enter password in UI -> unlocked strictly in memory via pikepdf

    You->>UI: Inspect reconciliation math & PDF lines in Staging Review
    opt Edit or Exclude a row
        UI->>API: PATCH /api/staging/{id}
        API->>Pipe: Re-run Stage 5 validate_statement()
        API-->>UI: Updated discrepancy & row status
    end

    You->>UI: Click "Approve & Commit to Ledger"
    UI->>API: POST /api/statements/{id}/approve
    API->>DB: Move active rows into transactions
    API->>Cat: Run priority-ordered rules (auto-classify)
    DB-->>UI: Committed & categorized

    You->>UI: Open Insights / Approved Ledger / Rules
    UI->>API: GET /api/insights/dashboard
    API->>Cat: Build MoM comparisons, 3M avg, top movers, recurring & outliers
    Cat-->>UI: Render charts & tables
```

---

### Stage-by-Stage Breakdown of the 6-Stage PDF Parser (`src/parser/`)

1. **Stage 1 — Pre-flight & In-Memory Decryption ([`preflight.py`](../src/parser/preflight.py)):**
   - Computes a raw `SHA-256` hash of the PDF bytes and rejects duplicates (`409 DuplicateStatementError`).
   - If the PDF is encrypted, unlocks it strictly in memory with `pikepdf`. Missing or wrong passwords raise typed errors (`PasswordRequiredError` / `InvalidPasswordError`) without saving or logging the password.
   - Extracts text per page with `pdfplumber` and rejects image-only/scanned PDFs (`ScannedPdfNotSupportedError`).
2. **Stage 2 — Bank Detection & Registry ([`registry.py`](../src/parser/registry.py), [`adapters/base.py`](../src/parser/adapters/base.py)):**
   - `ParserRegistry.with_default_adapters()` checks each bank adapter's `detect(first_page_text)` in priority order:
     - **CBD** ([`cbd.py`](../src/parser/adapters/cbd.py))
     - **Emirates NBD** ([`enbd.py`](../src/parser/adapters/enbd.py))
     - **First Abu Dhabi Bank / FAB** ([`fab.py`](../src/parser/adapters/fab.py))
     - **Mashreq Bank** ([`mashreq.py`](../src/parser/adapters/mashreq.py))
   - Falls back to [`GenericTableParser`](../src/parser/adapters/generic.py) if no specific bank matches.
3. **Stage 3 — Coordinate-Aware Layout Extraction ([`template.py`](../src/parser/adapters/template.py)):**
   - Strips repeating page headers/footers by vertical `y`-coordinates.
   - Groups words into rows and columns by `x`-coordinates, merges multi-line wrapped merchant descriptions into the parent transaction, skips non-posting memo lines (e.g., FAB `EB BOOKING` lines), and handles bank-specific quirks (such as ENBD `934.80CR` credits or Mashreq trailing `-` credits and reference-based loyalty deduplication).
4. **Stage 4 — Normalization & Provenance ([`models.py`](../src/parser/models.py)):**
   - Converts all dates to ISO-8601 (`YYYY-MM-DD`), inferring year rollovers (e.g., December to January on year-less `DD/MM` statements).
   - Converts amounts strictly via `Decimal` into integer minor units (`debit_minor`, `credit_minor`, `signed_amount_minor`).
   - Attaches `page_number`, `source_row_index`, and `raw_text_line` to every record.
5. **Stage 5 — Verification Gate ([`validator.py`](../src/parser/validator.py)):**
   - Checks statement-level balance reconciliation to exact **`0.00` tolerance**:
     - **Checking accounts:** `opening + total_credits - total_debits == closing`
     - **Credit cards:** `opening + total_debits - total_credits == closing`
   - When a printed running balance column is present, checks every single row sequentially and pinpoints discrepancies by `(page_number, source_row_index)`.
   - Flags dates outside the statement period, rows with both debit and credit, or suspected page-break duplicates.
6. **Stage 6 — SQLite Staging Gate ([`db.py`](../src/parser/db.py)):**
   - Writes the statement header to `statements` (`approval_status = 'PENDING'`) and rows to `staging_transactions` (`reconciliation_status = 'PASSED'` or `'FLAGGED'`).

---

### Categorization Engine & Spending Insights (`src/categorizer/`)

When you approve a statement (or click **Re-Apply Rules to Ledger**), [`classify_transaction`](../src/categorizer/engine.py) evaluates all active rules ordered by `priority ASC, id ASC`:

- **Priority 10–20 (Card Mechanics Neutralized First):** Credit card bill payments (`CARD_PAYMENT`), installment plan transfers (`EPP_ADJUSTMENT`), cashback redemptions (`CASHBACK`), internal transfers (`TRANSFER`), payroll/income (`INCOME`), and bank fees (`FEE_INTEREST`).
- **Priority 45–80 (Consumer Merchants & Refunds):** UAE groceries, dining/delivery (Deliveroo, Talabat), DEWA/utilities, Etisalat/du telecom, RTA/Careem/Salik transport, cloud subscriptions, airlines/hotels, pharmacy, and merchant refunds (`REFUND`).
- **Protected Manual Overrides:** If you click any category pill in **Approved Ledger** and change it manually, SQLite marks `is_manual_override = 1`. Future rule runs never overwrite your manual choice unless you explicitly click **Reset to Auto**.
- **Rule Safety Tools:** You can create a rule straight from any ledger row (`+ Rule`), click **Preview Matches** (`POST /api/rules/preview`) to see which rows would change or be shadowed before saving, or pause/edit/nudge priorities safely.

**How `Net Spend` Is Calculated in Insights ([`analytics.py`](../src/categorizer/analytics.py)):**

$$\text{Net Consumer Spend} = \sum(\text{Debits for EXPENSE and FEE\_INTEREST}) - \sum(\text{Credits for REFUND})$$

Bill payments, EPP conversions, and cashback redemptions are excluded from Net Spend and surfaced separately in the **Data Health** strip so paying off your credit card never counts as spending money twice.

---

## 4. SQLite Database Schema

LedgerGate stores all state in a single SQLite file (`expenses.db`) with WAL journal mode and foreign keys enabled:

```mermaid
erDiagram
    statements {
        int id PK
        string file_sha256 UK
        string bank_name
        string statement_type
        string currency
        string period_start
        string period_end
        int opening_balance_minor
        int closing_balance_minor
        string reconciliation_status
        string approval_status
    }

    staging_transactions {
        int id PK
        int statement_id FK
        string transaction_date
        string description
        int debit_minor
        int credit_minor
        int running_balance_minor
        int page_number
        int source_row_index
        string raw_text_line
        string reconciliation_status
        string review_status
    }

    transactions {
        int id PK
        int staging_transaction_id UK
        int statement_id FK
        int category_id FK
        int matched_rule_id FK
        string transaction_date
        string description
        string merchant_normalized
        string entry_kind
        int debit_minor
        int credit_minor
        int page_number
        int source_row_index
        string raw_text_line
        boolean is_manual_override
    }

    categories {
        int id PK
        string slug UK
        string name UK
        string default_entry_kind
        string color_hex
        boolean is_spend
    }

    categorization_rules {
        int id PK
        int category_id FK
        int priority
        string name
        string match_field
        string match_type
        string pattern
        string direction
        string entry_kind
        boolean is_active
    }

    statements ||--o{ staging_transactions : "stages rows before review"
    statements ||--o{ transactions : "commits approved rows"
    staging_transactions ||--o| transactions : "promotes on approval"
    categories ||--o{ transactions : "classifies"
    categories ||--o{ categorization_rules : "assigns"
    categorization_rules ||--o{ transactions : "matched_rule_id"
```

---

## 5. Repository Structure

```text
GAExpenseTracker/
├── src/
│   ├── parser/                 # 6-stage deterministic PDF parser & SQLite repository
│   │   ├── preflight.py        # SHA-256 dedup, in-memory pikepdf unlock, text-layer check
│   │   ├── registry.py         # Ordered bank adapter resolution
│   │   ├── adapters/           # CBD, ENBD, FAB, Mashreq + template engine + generic fallback
│   │   ├── models.py           # Strict Pydantic v2 models + Decimal minor-unit helpers
│   │   ├── validator.py        # 0.00-tolerance reconciliation & row-level discrepancy checks
│   │   ├── pipeline.py         # Stages 1-6 orchestrator
│   │   └── db.py               # SQLite schema, idempotent migrations, staging & ledger CRUD
│   ├── categorizer/            # Deterministic rules engine & spending analytics
│   │   ├── defaults.py         # 16 categories + 25 UAE-aware starter rules
│   │   ├── engine.py           # Priority matching & merchant fallback cleanup
│   │   └── analytics.py        # MoM comparisons, 3M avg, top movers, recurring & outliers
│   └── api/                    # FastAPI HTTP layer & static SPA host
│       ├── app.py              # App factory, CORS, /api/health, production static UI serving
│       ├── config.py           # Env resolution (DB path, static UI dir, CORS origins)
│       ├── schemas.py          # Exact decimal-string HTTP DTOs
│       └── routes/             # statements.py, ledger.py, categorization.py, insights.py
├── frontend/                   # React 19 + TypeScript + Vite web application
│   └── src/
│       ├── App.tsx             # Navigation shell, URL sync, shared state & drill-downs
│       ├── api/                # Typed fetch client + error hardening
│       ├── utils/format.ts     # Zero-float string currency/date/label formatters
│       ├── components/         # CoverageMatrix, ErrorBoundary
│       └── views/              # InsightsView, UploadView, StagingReviewView, LedgerView, RulesView
├── tests/                      # pytest suite + reportlab synthetic PDF generator
├── scripts/
│   ├── backup_sqlite.sh        # Safe online WAL SQLite backup + PRAGMA integrity_check
│   └── docker-entrypoint.sh    # Container permission fix + privilege drop to appuser
├── docs/
│   ├── ARCHITECTURE.md         # This architecture & stack reference
│   └── DEPLOYMENT.md           # Private VPS + Cloudflare Tunnel + CI/CD lifecycle runbook
├── Dockerfile                  # Multi-stage build (Node 22 UI compile -> Python 3.12 runtime)
├── docker-compose.yml          # Localhost-bound service + optional cloudflared & watchtower
└── .github/workflows/ci-cd.yml # Automated pytest, frontend build, smoke test & GHCR publish
```
