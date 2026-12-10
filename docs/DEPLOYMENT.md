# Deployment Guide — LedgerGate on a Private VPS with Cloudflare Tunnel

This guide walks you step-by-step through deploying **LedgerGate** on your own private VPS (Ubuntu/Debian) using **Docker**, **Cloudflare Tunnel**, **Cloudflare Zero Trust Access**, and **GitHub Actions CI/CD**.

You do **not** need to install Python, Node.js, Nginx, or manage SSL certificates on your VPS — everything runs inside one Docker container backed by a single SQLite file on disk.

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
LedgerGate Docker Container (127.0.0.1:8000)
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

LedgerGate is a single-user personal finance app and does **not** have a built-in login screen. Protect your subdomain at Cloudflare's edge **before** exposing it through your tunnel:

1. Go to the **Cloudflare Zero Trust** dashboard → **Access** → **Applications**.
2. Click **Add an application** → **Self-hosted**.
3. Configure the application:
   - **Application name:** `LedgerGate`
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

SSH into your VPS and create a dedicated folder for LedgerGate's configuration, SQLite database, and backups:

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

## Step 3: Start LedgerGate & Connect Cloudflare Tunnel

Choose **Option A** if `cloudflared` is already installed on your VPS host, or **Option B** if you want `cloudflared` managed inside this `docker-compose.yml`.

### Option A: Host-Installed `cloudflared` *(Most Common)*
1. Start LedgerGate (plus Watchtower so future merges to `main` deploy automatically):
   ```bash
   cd /srv/ledgergate
   docker compose --profile autoupdate up -d
   ```
   > LedgerGate binds strictly to `127.0.0.1:8000` on your VPS, so it is **not** reachable from the public internet.
2. Verify it is healthy locally on the VPS:
   ```bash
   curl -s http://127.0.0.1:8000/api/health
   # Expected output: {"status":"ok","phase":"3"}
   ```
3. In **Cloudflare Zero Trust → Networks → Tunnels → (Your Tunnel) → Public Hostname**, click **Add a public hostname**:
   - **Subdomain:** `expenses` (pick your domain)
   - **Service Type:** `HTTP`
   - **URL:** `127.0.0.1:8000`
4. Visit `https://expenses.yourdomain.com` in your browser, complete the Cloudflare Access login, and LedgerGate will load.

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

## Step 4: How Continuous Integration & Deployment (CI/CD) Works

Every code change follows a safe, automated pipeline defined in `.github/workflows/ci-cd.yml`:

1. **On Pull Request or feature branch push:**
   - Runs all `pytest` backend & parser tests (`Python 3.12`).
   - Typechecks and builds the React UI (`Node 22`).
   - Builds the Docker image and runs an automated smoke test (`/api/health`, static UI `/`, and online SQLite backup).
2. **On Merge to `main` (or version tag `v1.0.0`):**
   - Runs all checks above, then publishes a multi-architecture image (`linux/amd64` + `linux/arm64`) to:
     `ghcr.io/prajwalram8/gaexpensetracker:latest` (plus an immutable `sha-<commit>` tag).
3. **On Your VPS:**
   - **Automatic (with `--profile autoupdate`):** Watchtower checks GHCR every 5 minutes, pulls the new image, restarts `ledgergate`, and cleans up the old image while keeping `/srv/ledgergate/data/expenses.db` untouched.
   - **Manual update anytime** (if you prefer not to run Watchtower):
     ```bash
     cd /srv/ledgergate
     docker compose pull
     docker compose up -d
     ```

### Rolling Back to a Previous Version
Every build is also tagged with its commit SHA (`sha-xxxxxxx`). If an update ever behaves unexpectedly:
1. Edit `/srv/ledgergate/.env` and pin `LEDGERGATE_IMAGE=ghcr.io/prajwalram8/gaexpensetracker:sha-<previous-sha>`.
2. Run `docker compose pull && docker compose up -d`.

---

## Step 5: Automated Safe SQLite Backups & Restore

Because LedgerGate runs SQLite in **WAL mode**, never back up `/srv/ledgergate/data/expenses.db` with a plain `cp` while the app is running. Always use the included `backup_sqlite.sh` script, which uses SQLite's safe online backup API and runs `PRAGMA integrity_check` automatically.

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
