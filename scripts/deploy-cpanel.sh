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
  BIN_URL="https://github.com/anderasinggih/lvnpeacecloud/releases/download/latest/lvn-drive-linux-amd64"
  echo "==> Downloading latest prebuilt Linux binary..."
  rm -f bin/lvn-drive-linux-amd64.tmp
  curl --http1.1 -fL -C - --retry 5 --retry-delay 2 --retry-all-errors --connect-timeout 20 -o bin/lvn-drive-linux-amd64.tmp "$BIN_URL"
  chmod 755 bin/lvn-drive-linux-amd64.tmp
  mv -f bin/lvn-drive-linux-amd64.tmp bin/lvn-drive-linux-amd64
fi

if [[ -f ".env" ]]; then
  echo "==> Validating .env..."
  bash scripts/check-prod-env.sh .env
else
  echo "WARN: .env not found yet — create $ROOT_DIR/.env before starting the app."
fi

# Trigger zero-downtime Phusion Passenger restart in cPanel
touch tmp/restart.txt
echo "==> Done! Restart triggered (check lvn-drive.log and https://lvnpeace.com/health)."
