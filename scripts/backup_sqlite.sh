#!/usr/bin/env bash
set -euo pipefail
umask 077

DB_PATH="${1:-${EXPENSE_TRACKER_DB_PATH:-./data/expenses.db}}"
BACKUP_DIR="${2:-${BACKUP_DIR:-./backups}}"
RETENTION_DAYS="${RETENTION_DAYS:-30}"

if [[ ! -f "$DB_PATH" ]]; then
  echo "ERROR: SQLite database not found at '$DB_PATH'." >&2
  exit 1
fi

mkdir -p "$BACKUP_DIR"

TIMESTAMP="$(date -u +%Y%m%dT%H%M%SZ)"
BACKUP_FILE="${BACKUP_DIR}/expenses-${TIMESTAMP}.db"
TMP_FILE="${BACKUP_FILE}.tmp"

cleanup_tmp() {
  rm -f "$TMP_FILE"
}
trap cleanup_tmp EXIT

if command -v python3 >/dev/null 2>&1; then
  PY_BIN="python3"
elif command -v python >/dev/null 2>&1; then
  PY_BIN="python"
else
  PY_BIN=""
fi

if [[ -n "$PY_BIN" ]]; then
  "$PY_BIN" - "$DB_PATH" "$TMP_FILE" <<'PY'
import sqlite3
import sys

src_path = sys.argv[1]
dst_path = sys.argv[2]

src = sqlite3.connect(f"file:{src_path}?mode=ro", uri=True, timeout=30.0)
dst = sqlite3.connect(dst_path)
try:
    with dst:
        src.backup(dst)
    row = dst.execute("PRAGMA integrity_check;").fetchone()
    status = row[0] if row else "failed"
    if status != "ok":
        raise RuntimeError(f"Backup integrity_check returned {status!r}")
finally:
    dst.close()
    src.close()
PY
elif command -v sqlite3 >/dev/null 2>&1; then
  sqlite3 "$DB_PATH" ".backup '$TMP_FILE'"
  CHECK_OUT="$(sqlite3 "$TMP_FILE" "PRAGMA integrity_check;")"
  if [[ "$CHECK_OUT" != "ok" ]]; then
    echo "ERROR: Backup integrity_check returned '$CHECK_OUT'." >&2
    exit 1
  fi
else
  echo "ERROR: Neither python3/python nor sqlite3 CLI is available to perform a safe online backup." >&2
  exit 1
fi

chmod 600 "$TMP_FILE"
mv "$TMP_FILE" "$BACKUP_FILE"

if [[ "$RETENTION_DAYS" =~ ^[0-9]+$ ]] && (( RETENTION_DAYS > 0 )); then
  find "$BACKUP_DIR" -maxdepth 1 -name 'expenses-*.db' -type f -mtime +"$RETENTION_DAYS" -delete
fi

BYTE_SIZE="$(wc -c < "$BACKUP_FILE" | tr -d '[:space:]')"
echo "Backup verified ($BYTE_SIZE bytes): $BACKUP_FILE"
