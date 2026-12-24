#!/usr/bin/env bash
set -euo pipefail

ENV_FILE="${1:-.env}"
if [[ ! -f "$ENV_FILE" ]]; then
  echo "FAIL: $ENV_FILE not found"
  exit 1
fi

set -a
# shellcheck disable=SC1090
source "$ENV_FILE"
set +a

errors=0
fail() { echo "FAIL: $1"; errors=$((errors + 1)); }
pass() { echo "  OK: $1"; }

echo "Checking production environment: $ENV_FILE"

[[ "${BASE_URL:-}" == https://* ]] && pass "BASE_URL uses HTTPS ($BASE_URL)" || fail "BASE_URL must start with https://"
[[ "${FRONTEND_URL:-}" == https://* ]] && pass "FRONTEND_URL uses HTTPS" || fail "FRONTEND_URL must start with https://"
[[ "${WEBAUTHN_RP_ID:-}" != "" && "${WEBAUTHN_RP_ID:-}" != "localhost" ]] && pass "WEBAUTHN_RP_ID set ($WEBAUTHN_RP_ID)" || fail "WEBAUTHN_RP_ID must be your production domain (not localhost)"
[[ "${WEBAUTHN_ORIGINS:-}" == https://* ]] && pass "WEBAUTHN_ORIGINS uses HTTPS" || fail "WEBAUTHN_ORIGINS must match your https:// domain"

[[ "${SYNC_MODE:-}" == "webhook" ]] && pass "SYNC_MODE=webhook (realtime push)" || fail "SYNC_MODE must be 'webhook' in production"
[[ ${#WEBHOOK_SECRET} -ge 24 && "${WEBHOOK_SECRET:-}" != replace-with* ]] && pass "WEBHOOK_SECRET is strong" || fail "WEBHOOK_SECRET must be >= 24 random chars"

[[ ${#TOKEN_ENCRYPTION_KEY} -ge 32 && "${TOKEN_ENCRYPTION_KEY:-}" != replace-with* ]] && pass "TOKEN_ENCRYPTION_KEY set" || fail "TOKEN_ENCRYPTION_KEY must be generated via openssl rand -hex 32"
[[ ${#SESSION_SECRET} -ge 32 && "${SESSION_SECRET:-}" != replace-with* ]] && pass "SESSION_SECRET set" || fail "SESSION_SECRET must be generated via openssl rand -hex 32"

[[ -n "${GOOGLE_CLIENT_ID:-}" && "${GOOGLE_CLIENT_ID:-}" != your-client-id* ]] && pass "GOOGLE_CLIENT_ID set" || fail "GOOGLE_CLIENT_ID missing"
[[ -n "${GOOGLE_CLIENT_SECRET:-}" && "${GOOGLE_CLIENT_SECRET:-}" != your-client-secret* ]] && pass "GOOGLE_CLIENT_SECRET set" || fail "GOOGLE_CLIENT_SECRET missing"
[[ "${GOOGLE_REDIRECT_URL:-}" == https://*/auth/google/callback ]] && pass "GOOGLE_REDIRECT_URL uses HTTPS callback" || fail "GOOGLE_REDIRECT_URL must be https://<your-domain>/auth/google/callback"

[[ -n "${DB_NAME:-}" && -n "${DB_USER:-}" && -n "${DB_PASS:-}" ]] && pass "MySQL credentials set ($DB_USER@$DB_HOST/$DB_NAME)" || fail "DB_USER, DB_PASS, and DB_NAME must all be set in production"

if [[ $errors -gt 0 ]]; then
  echo ""
  echo "Found $errors production configuration issue(s). Fix them before deploying."
  exit 1
fi

echo ""
echo "All production checks passed. Ready to deploy!"
