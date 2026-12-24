# Production Deployment Guide (Arenhost / Linux Shared Hosting)

LVN Drive compiles into **1 static Linux binary** (`bin/lvn-drive-linux-amd64`) with the entire React PWA embedded inside Go. Zero Node.js or Go runtime needed on the server.

---

## 1. Build Single Linux Binary (on your Mac)

```bash
make build-linux
```

This builds `frontend/dist`, embeds it via `-tags embedweb`, and outputs `bin/lvn-drive-linux-amd64` (~18 MB).

---

## 2. Configure Production `.env` on Arenhost

Create `.env` in the same directory as `lvn-drive-linux-amd64`:

```env
PORT=8080
BASE_URL=https://drive.yourdomain.com
FRONTEND_URL=https://drive.yourdomain.com

# Face ID / Touch ID (Passkeys) — must match your exact HTTPS domain
WEBAUTHN_RP_ID=drive.yourdomain.com
WEBAUTHN_RP_NAME=LVN Drive
WEBAUTHN_ORIGINS=https://drive.yourdomain.com

# MySQL / MariaDB (cPanel MySQL Databases)
DB_HOST=127.0.0.1
DB_PORT=3306
DB_USER=cpaneluser_drive
DB_PASS=strong-mysql-password
DB_NAME=cpaneluser_lvnpeace_drive
DB_MAX_OPEN_CONNS=10
DB_MAX_IDLE_CONNS=5

# Generate BOTH with: openssl rand -hex 32
TOKEN_ENCRYPTION_KEY=<64-hex-chars>
SESSION_SECRET=<64-hex-chars>
THUMB_CACHE_DIR=./data/thumbs

# Google OAuth 2.0
GOOGLE_CLIENT_ID=<your-client-id>.apps.googleusercontent.com
GOOGLE_CLIENT_SECRET=<your-client-secret>
GOOGLE_REDIRECT_URL=https://drive.yourdomain.com/auth/google/callback
OWNER_GOOGLE_EMAIL=you@gmail.com

# Realtime Google Drive Webhook Push (1-2s sync, zero polling overhead)
SYNC_MODE=webhook
WEBHOOK_SECRET=<generate-with-openssl-rand-hex-24>
```

Validate before starting:

```bash
chmod +x scripts/check-prod-env.sh
./scripts/check-prod-env.sh .env
```

---

## 3. Publish Google OAuth App (Prevents 7-Day Token Expiry!)

While an OAuth Consent Screen is in **Testing** mode, Google expires refresh tokens every **7 days**. Once your HTTPS domain is live:

1. Open **Google Cloud Console → APIs & Services → Credentials → Your OAuth 2.0 Web Client**:
   - Add Authorized JavaScript origin: `https://drive.yourdomain.com`
   - Add Authorized redirect URI: `https://drive.yourdomain.com/auth/google/callback`
2. Open **Google Auth Platform → Branding / OAuth Consent Screen**:
   - **App home page:** `https://drive.yourdomain.com/`
   - **Privacy policy link:** `https://drive.yourdomain.com/privacy` *(built-in public page, HTTP 200)*
   - **Terms of service link:** `https://drive.yourdomain.com/terms` *(built-in public page, HTTP 200)*
   - **Authorized domains:** `yourdomain.com`
3. Open **Audience → Publish App** → confirm moving from **Testing** to **In Production**.
   - Refresh tokens now stay valid indefinitely (no weekly reconnect!).

---

## 4. Upload & Run on Arenhost

1. Upload `bin/lvn-drive-linux-amd64` and `.env` to your app directory (e.g. `~/lvn-drive/`).
2. `chmod +x ~/lvn-drive/lvn-drive-linux-amd64`
3. Run via your Arenhost reverse proxy / Supervisor / systemd / cPanel Application Manager listening on `PORT=8080`, forwarding `https://drive.yourdomain.com` → `http://127.0.0.1:8080`:
   - Make sure your reverse proxy passes `X-Forwarded-For`, disables buffering on `/api/events` (SSE), and sets `client_max_body_size 16M` (each upload chunk is 4 MB).
4. Verify health & migrations:
   ```bash
   curl -s https://drive.yourdomain.com/health
   # {"status":"ok"}
   ```
   SQL migrations (`001_init.sql`, `002_file_capabilities.sql`, `003_protected_folders.sql`) apply automatically on first boot.
5. Open `https://drive.yourdomain.com` on your Mac & iPhone Safari → tap **Share → Add to Home Screen** for fullscreen PWA + Face ID / Touch ID Passkey unlock!
