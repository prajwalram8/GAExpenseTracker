# Deployment Guide — PLEDGE on a Private VPS with Cloudflare Tunnel

This guide walks you step-by-step through deploying **PLEDGE** (**P**ersonal **Ledge**r) on your own private VPS (Ubuntu/Debian) using **Docker**, **Cloudflare Tunnel**, **Cloudflare Zero Trust Access**, and **GitHub Actions CI/CD**.

You do **not** need to install Python, Node.js, Nginx, or manage SSL certificates on your VPS — everything runs inside one Docker container backed by a single SQLite file on disk. *(Note: infrastructure identifiers such as the `ledgergate` container name, `/srv/ledgergate`, `expenses.db`, and `LEDGERGATE_IMAGE` stay unchanged so existing deployments upgrade seamlessly.)*

---

## Architecture at a Glance

```text
Your Browser (Laptop / Phone)
      │  HTTPS (managed by Cloudflare)
      ▼
Cloudflare Zero Trust Access  ──▶ Blocks everyone except your approved email(s)
      │
      ▼
Cloudflare Tunnel (cloudflared)
      │  Private encrypted tunnel (zero open VPS ports)
      ▼
PLEDGE Docker Container (127.0.0.1:8000)
      │  FastAPI serves both /api/* and the built React UI
      ▼
Persistent VPS Folder: /srv/ledgergate/data/expenses.db
```

---

## Before You Start (Prerequisites)

1. **Private VPS** running Linux (e.g., Ubuntu 24.04) with **Docker** and **Docker Compose v2** installed.
   - Verify with:
     ```bash
     docker --version
     docker compose version
     ```
2. **Domain on Cloudflare** with a **Cloudflare Tunnel** already running (or ready to create).
3. **GitHub repository** (`prajwalram8/GAExpenseTracker`) with the branch merged to `main` so GitHub Actions builds and publishes the container image (`ghcr.io/prajwalram8/gaexpensetracker:latest`).

---

## Step 1: Lock Down Access with Cloudflare Zero Trust Access *(Do This First)*

PLEDGE is a single-user personal finance app and does **not** have a built-in login screen. Protect your subdomain at Cloudflare's edge **before** exposing it through your tunnel:

1. Go to the **Cloudflare Zero Trust** dashboard → **Access** → **Applications**.
2. Click **Add an application** → **Self-hosted**.
3. Configure the application:
   - **Application name:** `PLEDGE`
   - **Session duration:** `24 hours` (or `7 days` for convenience)
   - **Subdomain / Domain:** e.g. `expenses.yourdomain.com`
4. Add an **Access Policy**:
   - **Policy name:** `Only Me`
   - **Action:** `Allow`
   - **Include rule:** Selector = **Emails**, Value = *your personal email address*
5. Save the application.

Now anyone visiting `https://expenses.yourdomain.com` must verify via Cloudflare's One-Time PIN (sent to your email) or your configured Identity Provider (such as Google) before a single request reaches your VPS.

---

## Step 2: Prepare the App Folder on Your VPS

SSH into your VPS and create a dedicated folder for PLEDGE's configuration, SQLite database, and backups:

```bash
mkdir -p /srv/ledgergate/data /srv/ledgergate/backups /srv/ledgergate/scripts
cd /srv/ledgergate

# Download the deployment files from your repository's main branch
curl -fsSLO https://raw.githubusercontent.com/prajwalram8/GAExpenseTracker/main/docker-compose.yml
curl -fsSLO https://raw.githubusercontent.com/prajwalram8/GAExpenseTracker/main/.env.example
curl -fsSL -o scripts/backup_sqlite.sh https://raw.githubusercontent.com/prajwalram8/GAExpenseTracker/main/scripts/backup_sqlite.sh
chmod +x scripts/backup_sqlite.sh

cp .env.example .env
```

### If Your GitHub Repository / Package Is Private
If you switch `GAExpenseTracker` (or its GHCR package) to **Private**, authenticate Docker on your VPS once:
1. On GitHub → **Settings → Developer settings → Personal access tokens → Tokens (classic)**, create a token with **only** the `read:packages` scope.
2. On your VPS, run:
   ```bash
   echo "YOUR_GITHUB_PAT" | docker login ghcr.io -u prajwalram8 --password-stdin
   ```
   *(If your repo and GHCR package remain public, you can skip `docker login`.)*

---

## Step 3: Start PLEDGE & Connect Cloudflare Tunnel

Choose **Option A** if `cloudflared` is already installed on your VPS host, or **Option B** if you want `cloudflared` managed inside this `docker-compose.yml`.

### Option A: Host-Installed `cloudflared` *(Most Common)*
1. Start PLEDGE (plus Watchtower so future merges to `main` deploy automatically):
   ```bash
   cd /srv/ledgergate
   docker compose --profile autoupdate up -d
   ```
   > PLEDGE binds strictly to `127.0.0.1:8000` on your VPS, so it is **not** reachable from the public internet.
2. Verify it is healthy locally on the VPS:
   ```bash
   curl -s http://127.0.0.1:8000/api/health
   # Expected output: {"status":"ok","phase":"3"}
   ```
3. In **Cloudflare Zero Trust → Networks → Tunnels → (Your Tunnel) → Public Hostname**, click **Add a public hostname**:
   - **Subdomain:** `expenses` (pick your domain)
   - **Service Type:** `HTTP`
   - **URL:** `127.0.0.1:8000`
4. Visit `https://expenses.yourdomain.com` in your browser, complete the Cloudflare Access login, and PLEDGE will load.

### Option B: Containerized `cloudflared` via Docker Compose
1. In **Cloudflare Zero Trust → Networks → Tunnels**, copy your Tunnel Token.
2. Edit `/srv/ledgergate/.env` and set:
   ```env
   CLOUDFLARE_TUNNEL_TOKEN=eyJhIjoi...your-token...
   ```
3. Restrict `.env` permissions and start all services:
   ```bash
   chmod 600 /srv/ledgergate/.env
   cd /srv/ledgergate
   docker compose --profile tunnel --profile autoupdate up -d
   ```
4. In Cloudflare Tunnel → **Public Hostname**, set the Service URL to **`ledgergate:8000`** (type `HTTP`).

---

## Step 4: How Packaging & the CI/CD Lifecycle Work

### Local Development vs. Production Packaging
In development you run two servers (Vite `:5173` for hot-reload and FastAPI `:8000` for Python). In production, our multi-stage `Dockerfile` eliminates Node.js from your VPS completely:

```mermaid
flowchart LR
    Code["GitHub Repository (Python + React)"] --> Stage1["Docker Build Stage 1 (Node 22)"]
    Stage1 -->|"npm run build -> frontend/dist"| Stage2["Docker Build Stage 2 (Python 3.12 Slim)"]
    Code -->|"src/ + scripts/ + pyproject.toml"| Stage2
    Stage2 --> Image["Single GHCR Container Image"]
    Image -->|"Pulls & runs on 127.0.0.1:8000"| VPS["Private VPS (FastAPI serves UI + /api/*)"]
    VPS <-->|"Mounted Host Volume"| Disk[("/srv/ledgergate/data/expenses.db")]
```

### End-to-End CI/CD & Operational Lifecycle

Every change follows 5 predictable stages from your edit to your live VPS:

```mermaid
sequenceDiagram
    actor Dev as "You / Branch Edit"
    participant GH as "GitHub (feat branch -> main)"
    participant GHA as "GitHub Actions (.github/workflows/ci-cd.yml)"
    participant GHCR as "GitHub Container Registry (ghcr.io)"
    participant WT as "Watchtower on VPS (optional)"
    participant App as "PLEDGE Container (127.0.0.1:8000)"
    participant DB as "VPS Disk (/srv/ledgergate/data)"

    Dev->>GH: 1. Push branch or open Pull Request
    GH->>GHA: Trigger CI checks
    GHA->>GHA: Job 1: pytest -v (synthetic PDFs + API)
    GHA->>GHA: Job 2: lint + check:css + vitest + npm run build
    GHA->>GHA: Job 3: docker build + live container smoke test
    Note over GHA,GHCR: Feature branches stop after smoke test (no image published yet)

    Dev->>GH: 2. Merge PR into main (or push tag v1.x)
    GH->>GHA: Re-run all 3 CI jobs
    GHA->>GHCR: 3. Push linux/amd64 + linux/arm64 images (:latest & :sha-xxxx)

    WT->>GHCR: 4. Poll every 5 min for new :latest digest
    GHCR-->>WT: New digest found -> pull image
    WT->>App: Stop old container & start new container
    App->>DB: docker-entrypoint.sh checks permissions + init_schema() migrates DB
    Note over App,DB: Existing statements, rules & transactions stay untouched on host disk
```

### What Happens in Each Lifecycle Phase

1. **Continuous Integration (Every Branch Push & Pull Request):**
   - Defined in [`.github/workflows/ci-cd.yml`](../.github/workflows/ci-cd.yml).
   - Runs **Backend & Parser Tests (`pytest -v`)**, **Frontend Typecheck & Build (`tsc -b && vite build`)**, and a **Docker Smoke Test** that actually boots the container and tests `GET /api/health`, `GET /`, and `/app/scripts/backup_sqlite.sh` inside Docker before anything is allowed to publish.
2. **Continuous Delivery Build (Only on Merge to `main` or `v*` Tag):**
   - GitHub Actions builds both Intel/AMD (`linux/amd64`) and ARM (`linux/arm64`) images and pushes them to `ghcr.io/prajwalram8/gaexpensetracker:latest` plus an immutable commit tag `sha-<commit>`.
3. **VPS Deployment & Safe Schema Upgrades:**
   - **Automatic (`--profile autoupdate`):** Watchtower checks GHCR every 5 minutes, pulls any new `:latest` image, cleanly swaps the container, and deletes old unused layers.
   - **Manual update anytime** (if you prefer full manual control without Watchtower):
     ```bash
     cd /srv/ledgergate
     docker compose pull
     docker compose up -d
     ```
   - On every container start, [`docker-entrypoint.sh`](../scripts/docker-entrypoint.sh) ensures `/app/data` and `/app/backups` permissions belong to non-root `appuser`, and FastAPI runs `db.init_schema()`, which automatically applies any new columns or tables to `/srv/ledgergate/data/expenses.db` without wiping existing data.
4. **Live Request Traffic Lifecycle:**
   - **Browser → Cloudflare HTTPS → Cloudflare Zero Trust Access** (verifies your email OTP/Google login at the edge) **→ `cloudflared` encrypted tunnel → `127.0.0.1:8000` inside your VPS**. Your VPS firewall needs zero open inbound HTTP/HTTPS ports.
5. **Day-2 Rollback (If an Update Ever Misbehaves):**
   - Because every CI release has an immutable SHA tag, rolling back takes 30 seconds:
     1. Edit `/srv/ledgergate/.env` and set `LEDGERGATE_IMAGE=ghcr.io/prajwalram8/gaexpensetracker:sha-<previous-sha>`.
     2. Run `docker compose pull && docker compose up -d`.

---

## Step 5: Automated Safe SQLite Backups & Restore

Because PLEDGE runs SQLite in **WAL mode**, never back up `/srv/ledgergate/data/expenses.db` with a plain `cp` while the app is running. Always use the included `backup_sqlite.sh` script, which uses SQLite's safe online backup API and runs `PRAGMA integrity_check` automatically.

### Test a Manual Backup Now
```bash
docker exec ledgergate /app/scripts/backup_sqlite.sh
ls -lh /srv/ledgergate/backups/
```

### Schedule a Daily 3:00 AM Cron Job (30-Day Retention)
Run `crontab -e` on your VPS and add:
```cron
0 3 * * * docker exec ledgergate /app/scripts/backup_sqlite.sh >> /srv/ledgergate/backups/backup.log 2>&1
```

### Optional Off-Site Encrypted Backup (Recommended)
To protect against full VPS disk failure, sync `/srv/ledgergate/backups/` daily to Google Drive or S3 using [`rclone`](https://rclone.org/) with a `crypt` remote so backups leave your VPS encrypted.

### How to Restore from a Backup
```bash
cd /srv/ledgergate
docker compose stop ledgergate

# Safety copy of the current DB before replacing
cp data/expenses.db data/expenses.db.before-restore
rm -f data/expenses.db-wal data/expenses.db-shm

# Copy the chosen verified snapshot into place
cp backups/expenses-YYYYMMDDTHHMMSSZ.db data/expenses.db

docker compose start ledgergate
```

---

## Day-to-Day Operations & Troubleshooting

| Task / Issue | Command / Fix |
| :--- | :--- |
| **Check running status & health** | `docker ps` and `curl -s http://127.0.0.1:8000/api/health` |
| **View live server logs** | `docker logs -f --tail 100 ledgergate` |
| **Restart the app** | `cd /srv/ledgergate && docker compose restart ledgergate` |
| **Cloudflare shows `502 Bad Gateway`** | Confirm `docker ps` shows `ledgergate` as `healthy` and that your Tunnel URL matches your setup (`127.0.0.1:8000` for host `cloudflared`, or `ledgergate:8000` for `--profile tunnel`). |
| **Database permission error on startup** | The container entrypoint automatically runs `chown -R appuser:appuser /app/data /app/backups` on start. Run `docker compose restart ledgergate` and inspect `docker logs ledgergate`. |
| **PDF passwords & privacy** | PDF passwords are sent over Cloudflare HTTPS, decrypted strictly in memory by `pikepdf`, and never logged or written to SQLite or disk. |
