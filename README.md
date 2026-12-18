# PLEDGE — See Where Your Money Went

**PLEDGE** (**P**ersonal **Ledge**r) is a deterministic, privacy-first personal expense tracker with a **6-stage PDF statement parser**, **explicit Staging Gate verification**, **priority-ordered categorization rules**, and **month-over-month spending insights**.

---

## Documentation

| Guide | What It Covers |
| :--- | :--- |
| **[`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md)** | Tech stack ("what builds what"), 6-stage PDF pipeline, Staging Gate, Categorization/Insights math, SQLite schema, and end-to-end diagrams |
| **[`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md)** | Single-container Docker packaging, CI/CD release lifecycle, Cloudflare Zero Trust Access + Tunnel VPS setup, backups, and rollbacks |

---

## Key Architecture & Financial Guarantees

- **6-Stage Deterministic PDF Pipeline (`src/parser/`):**
  1. **Pre-flight & Decryption (`preflight.py`):** `SHA-256` duplicate statement rejection, strictly in-memory `pikepdf` decryption (passwords are never logged or saved to SQLite/disk), and text-layer validation.
  2. **Bank Adapters & Generic Fallback (`registry.py`, `adapters/`):** Dedicated credit-card adapters for **CBD**, **Emirates NBD**, **FAB**, and **Mashreq**, plus a coordinate-aware `GenericTableParser` fallback.
  3. **Coordinate Extraction (`template.py`, `generic.py`):** Header/footer stripping, multi-line description merging, dual-date & Dec→Jan year-less rollover inference, and page-break carry-over deduplication.
  4. **Strict Pydantic Models (`models.py`):** Every transaction retains full provenance (`statement_id`, `page_number`, `source_row_index`, `raw_text_line`) and normalizes dates to ISO-8601 (`YYYY-MM-DD`).
  5. **Verification Gate (`validator.py`):** Reconciles opening balance + credits/debits against the printed closing balance to **`0.00` tolerance**, pinpointing discrepancies by page and row.
  6. **Staging Gate (`db.py`):** Parsed statements always land in `staging_transactions` first and never auto-commit to `transactions`.
- **Zero Floating-Point Math:** All Python currency math uses `decimal.Decimal` and SQLite stores exact `INTEGER` minor units (`fils`/`cents`) with zero `REAL` columns.
- **Categorization & Insights (`src/categorizer/`):** Priority-ordered rules separate consumer spend (`EXPENSE`, `FEE_INTEREST`, `REFUND`) from credit-card mechanics (`CARD_PAYMENT`, `EPP_ADJUSTMENT`, `CASHBACK`), protect manual overrides, and expose dry-run rule previews (`POST /api/rules/preview`).

---

## Local Development Quickstart

### Backend + `pytest`
```bash
python3.12 -m venv .venv
source .venv/bin/activate
pip install -e ".[dev]"
pytest -v

# Start local FastAPI API
uvicorn api.app:app --host 127.0.0.1 --port 8000 --reload
```

### Frontend (Dev Mode)
```bash
npm --prefix frontend install
npm --prefix frontend run dev
```
Open `http://localhost:5173` (Vite proxies `/api/*` requests to `127.0.0.1:8000`).

---

## Private VPS Deployment (Cloudflare Tunnel + Cloudflare Access)

> For the complete step-by-step setup, rollback, backup, restore, and troubleshooting runbook, see **[`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md)**.

In production, PLEDGE builds into a **single Docker container** where FastAPI serves both `/api/*` and the compiled React UI (`frontend/dist/`) on port `8000`. Your SQLite database stays outside the container in `./data/expenses.db`. *(Note: infrastructure identifiers such as the `ledgergate` container name, `/srv/ledgergate` folder, `expenses.db`, and environment variables stay unchanged so existing deployments upgrade seamlessly.)*

### Step 1: Put Cloudflare Zero Trust Access in Front of Your Subdomain *(Critical)*
PLEDGE is a single-user local-first app without built-in user login screens. Protect your subdomain at Cloudflare's edge before pointing traffic to your VPS:

1. Open **Cloudflare Zero Trust** → **Access** → **Applications** → **Add an application** → **Self-hosted**.
2. Set the hostname to your subdomain (for example, `expenses.yourdomain.com`).
3. Create an **Allow** policy matching **only your email address** (One-Time PIN or Google sign-in).
   *Cloudflare now blocks any unauthenticated visitor before traffic ever reaches your server.*

### Step 2: Set Up the App Folder on Your VPS
SSH into your VPS (with Docker + Docker Compose installed) and create a dedicated folder:

```bash
mkdir -p /srv/ledgergate/data /srv/ledgergate/backups
cd /srv/ledgergate

# Download docker-compose.yml, .env.example, and backup script from this repo
curl -fsSLO https://raw.githubusercontent.com/prajwalram8/GAExpenseTracker/main/docker-compose.yml
curl -fsSLO https://raw.githubusercontent.com/prajwalram8/GAExpenseTracker/main/.env.example
mkdir -p scripts
curl -fsSL -o scripts/backup_sqlite.sh https://raw.githubusercontent.com/prajwalram8/GAExpenseTracker/main/scripts/backup_sqlite.sh
chmod +x scripts/backup_sqlite.sh

cp .env.example .env
```

*(Note: If you set this GitHub repository to Private, run `docker login ghcr.io` once on your VPS with a read-only GitHub Personal Access Token (`read:packages`) so Docker and Watchtower can pull your private container image.)*

### Step 3: Start PLEDGE & Connect Cloudflare Tunnel

Pick whichever way you already run `cloudflared`:

- **If `cloudflared` runs directly on your VPS host (most common):**
  1. Start PLEDGE (plus Watchtower for automatic updates whenever you merge to `main`):
     ```bash
     docker compose --profile autoupdate up -d
     ```
     PLEDGE binds **only to `127.0.0.1:8000`** — it is never exposed to the public internet.
  2. In **Cloudflare Zero Trust → Networks → Tunnels → Public Hostname**, add:
     - Subdomain/Domain: `expenses.yourdomain.com`
     - Service Type: `HTTP`
     - URL: `127.0.0.1:8000`

- **If you want `cloudflared` managed inside this same `docker-compose.yml`:**
  1. Paste your Tunnel token into `.env` (`CLOUDFLARE_TUNNEL_TOKEN=...`).
  2. Start PLEDGE + Tunnel + Watchtower:
     ```bash
     docker compose --profile tunnel --profile autoupdate up -d
     ```
  3. Point the Cloudflare Tunnel Public Hostname URL to `http://ledgergate:8000`.

### Step 4: How Continuous Integration & Deployment Works
1. Every push or pull request runs **GitHub Actions** (`.github/workflows/ci-cd.yml`):
   - Runs the full `pytest` suite.
   - Lints, verifies static CSS classes, runs Vitest unit tests, and builds the React frontend.
   - Builds the Docker image and runs an automated smoke test (`/api/health`, static UI `/`, and online SQLite backup).
2. Whenever you merge a PR to `main`, GitHub Actions builds and publishes a fresh container image to `ghcr.io/prajwalram8/gaexpensetracker:latest`.
3. If `--profile autoupdate` (Watchtower) is running, your VPS pulls the updated image automatically within ~5 minutes while keeping `/srv/ledgergate/data/expenses.db` intact. (Or update manually anytime with `docker compose pull && docker compose up -d`.)

### Step 5: Safe Automated Daily SQLite Backups
SQLite uses WAL mode, so always back up via SQLite's online backup API rather than copying the file directly. Test it anytime:

```bash
docker exec ledgergate /app/scripts/backup_sqlite.sh
```

Add a daily 3:00 AM cron job on your VPS (`crontab -e`) keeping 30 days of verified snapshots in `/srv/ledgergate/backups/`:

```cron
0 3 * * * docker exec ledgergate /app/scripts/backup_sqlite.sh >> /srv/ledgergate/backups/backup.log 2>&1
```
