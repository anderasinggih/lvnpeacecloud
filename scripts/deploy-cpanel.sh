#!/usr/bin/env bash
set -euo pipefail

# 1-command Git deploy / update script for Arenhost cPanel Terminal.
# Usage:
#   ./scripts/deploy-cpanel.sh          # git pull + download prebuilt Linux binary + restart
#   ./scripts/deploy-cpanel.sh --build  # git pull + compile from source on server + restart

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

echo "==> Pulling latest code from origin/main..."
git pull --ff-only origin main

mkdir -p bin data/thumbs tmp

if [[ "${1:-}" == "--build" ]]; then
  echo "==> Building from source on server..."
  make build-linux
else
  BIN_URL="https://github.com/anderasinggih/lvnpeacecloud/releases/download/latest/lvn-drive-linux-amd64.gz"
  TMP_GZ="bin/lvn-drive-linux-amd64.gz.tmp"
  TMP_BIN="bin/lvn-drive-linux-amd64.tmp"
  echo "==> Downloading latest prebuilt Linux binary (gzipped ~7MB)..."
  rm -f "$TMP_GZ" "$TMP_BIN"
  for attempt in 1 2 3 4 5; do
    if curl --http1.1 -fL --connect-timeout 20 -o "$TMP_GZ" "$BIN_URL" && gzip -t "$TMP_GZ" 2>/dev/null; then
      break
    fi
    rm -f "$TMP_GZ"
    if [[ "$attempt" -eq 5 ]]; then
      echo "ERROR: failed to download binary after 5 attempts." >&2
      exit 1
    fi
    echo "==> Download interrupted or build still uploading (attempt $attempt/5), retrying in 5s..."
    sleep 5
  done
  gunzip -c "$TMP_GZ" > "$TMP_BIN"
  rm -f "$TMP_GZ"
  chmod 755 "$TMP_BIN"
  mv -f "$TMP_BIN" bin/lvn-drive-linux-amd64
fi

if [[ -f ".env" ]]; then
  echo "==> Validating .env..."
  bash scripts/check-prod-env.sh .env
else
  echo "WARN: .env not found yet — create $ROOT_DIR/.env before starting the app."
fi

touch tmp/restart.txt
pkill -TERM -f "$ROOT_DIR/bin/lvn-drive-linux-amd64" 2>/dev/null || true
echo "==> Done! Reloaded Go binary (check lvn-drive.log and https://lvnpeace.my.id/health)."
