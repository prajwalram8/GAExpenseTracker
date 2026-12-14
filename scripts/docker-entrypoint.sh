#!/usr/bin/env bash
set -euo pipefail

mkdir -p /app/data /app/backups

if [[ "$(id -u)" == "0" ]]; then
  chown -R appuser:appuser /app/data /app/backups
  exec gosu appuser "$@"
fi

exec "$@"
