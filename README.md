# LVN Drive

Personal, high-speed, self-hosted cloud storage interface backed by Google Drive and MySQL/MariaDB. Built with **Go** + **React 19** + **Tailwind CSS v4** as a single Linux binary + fullscreen iOS/macOS PWA.

## Highlights

- **Passwordless-First Security**: Unlock daily with Face ID / Touch ID (WebAuthn Passkeys), backed up by an auto-generated 12-word BIP-39 Recovery Phrase (Argon2id hashed) and optional Google Owner recovery login.
- **Multi-Account Google Drive**: Connect multiple Google Drive accounts behind a modular `storage.Provider` Go interface with AES-256-GCM encrypted OAuth tokens and 1-click switching.
- **Instant Local MySQL Index & Realtime Sync**: Sub-20ms folder navigation and full-text search via MySQL/MariaDB with explicit `SYNC_MODE=webhook` (Google Drive `changes.watch` + SSE push) or `SYNC_MODE=poll` (local development) — zero silent fallbacks.
- **Native Desktop & iOS PWA Feel**:
  - Floating frosted top header & unified floating iOS dock capsule with safe-area notch support.
  - macOS Finder sculpted folder icons, frameless photo & video grid, and full-screen media lightbox with seekable HTTP `Range` video streaming.
  - Right-click macOS context menu, `⌘A` / `⌘`-click / `Shift`-click multi-select bulk actions, and Drive capability-aware permissions (read-only shared items hide destructive actions).
  - Built-in cloud **Compress (`.zip`)** and **Extract (`.zip`, `.tar.gz`, `.tgz`, `.tar`)** tools.
  - Dedicated `/settings` route with grouped decks, custom tags, and password-protected public share links (`/s/:slug`).

## Architecture

```
backend/
├── cmd/server/           # Entrypoint & strict startup wiring
└── internal/
    ├── api/              # Modular HTTP handlers & middleware
    ├── archive/          # Pure-Go ZIP/TAR.GZ cloud compress & extract
    ├── auth/             # WebAuthn Passkeys, BIP-39 + Argon2id, signed sessions
    ├── config/           # Strict fail-loudly environment loader
    ├── crypto/           # AES-256-GCM, Argon2id, HMAC, BIP-39 helpers
    ├── db/               # MySQL repositories & numbered SQL migrations
    ├── gdrive/           # Google Drive OAuth2, StorageProvider, syncer
    ├── model/            # Shared domain models
    ├── realtime/         # SSE pub/sub broker
    ├── storage/          # Modular StorageProvider interface (future R2/S3/VPS)
    └── web/              # Dev proxy / embedded prod frontend (`-tags embedweb`)
frontend/
└── src/
    ├── features/         # auth, files, layout, preview, settings, shares, upload
    ├── lib/              # API client, WebAuthn helpers, formatters, types
    └── ui/               # Shared modals & icons (macOS Finder folder SVG)
```

## Quick Start (Local Development)

1. **Copy environment template** and generate secrets:
   ```bash
   cp .env.example .env
   # Generate TOKEN_ENCRYPTION_KEY and SESSION_SECRET with:
   openssl rand -hex 32
   ```
2. **Create MySQL database** (`lvnpeace_drive`) — SQL migrations in `backend/internal/db/migrations/` run automatically on startup.
3. **Run backend & frontend**:
   ```bash
   make dev-backend
   make dev-frontend
   ```
   Open `http://localhost:5173`.

## Production Build (Single Linux Binary)

```bash
make build-linux
```

Produces a self-contained static binary at `bin/lvn-drive-linux-amd64` with the React frontend embedded via Go `embed`. For HTTPS production hosting, set `SYNC_MODE=webhook`, `BASE_URL=https://your-domain`, `WEBAUTHN_RP_ID=your-domain`, and `WEBHOOK_SECRET`.
