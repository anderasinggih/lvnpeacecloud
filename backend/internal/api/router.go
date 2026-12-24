package api

import (
	"io/fs"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"time"

	"lvnpeace/backend/internal/archive"
	"lvnpeace/backend/internal/auth"
	"lvnpeace/backend/internal/config"
	"lvnpeace/backend/internal/db"
	"lvnpeace/backend/internal/gdrive"
	"lvnpeace/backend/internal/organizer"
	"lvnpeace/backend/internal/preview"
	"lvnpeace/backend/internal/realtime"
	"lvnpeace/backend/internal/storage"
	"lvnpeace/backend/internal/web"
	"lvnpeace/backend/internal/webdav"
)

type Server struct {
	cfg         config.Config
	db          *db.DB
	auth        *auth.Service
	oauth       *gdrive.OAuthManager
	provider    storage.Provider
	archive     *archive.Service
	preview     *preview.Service
	organizer   *organizer.Service
	webdav      *webdav.Service
	broker      *realtime.Broker
	authLimiter *ipRateLimiter
}

func NewServer(
	cfg config.Config,
	database *db.DB,
	authSvc *auth.Service,
	oauthMgr *gdrive.OAuthManager,
	provider storage.Provider,
	archiveSvc *archive.Service,
	previewSvc *preview.Service,
	organizerSvc *organizer.Service,
	webdavSvc *webdav.Service,
	broker *realtime.Broker,
) *Server {
	return &Server{
		cfg:         cfg,
		db:          database,
		auth:        authSvc,
		oauth:       oauthMgr,
		provider:    provider,
		archive:     archiveSvc,
		preview:     previewSvc,
		organizer:   organizerSvc,
		webdav:      webdavSvc,
		broker:      broker,
		authLimiter: newIPRateLimiter(10, time.Minute),
	}
}

func (s *Server) Handler() http.Handler {
	mux := http.NewServeMux()

	// Health
	mux.HandleFunc("GET /health", func(w http.ResponseWriter, r *http.Request) {
		writeJSON(w, http.StatusOK, map[string]string{"status": "ok"})
	})

	// Auth (Public ceremony & owner login endpoints — brute-force rate limited)
	mux.HandleFunc("GET /auth/status", s.handleAuthStatus)
	mux.HandleFunc("POST /auth/setup", s.withRateLimit(s.authLimiter, s.handleAuthSetup))
	mux.HandleFunc("POST /auth/passphrase", s.withRateLimit(s.authLimiter, s.handlePassphraseLogin))
	mux.HandleFunc("POST /auth/passkey/login/begin", s.withRateLimit(s.authLimiter, s.handleBeginPasskeyLogin))
	mux.HandleFunc("POST /auth/passkey/login/finish", s.withRateLimit(s.authLimiter, s.handleFinishPasskeyLogin))
	mux.HandleFunc("GET /auth/google/login", s.handleGoogleOwnerLogin)
	mux.HandleFunc("GET /auth/google/callback", s.handleGoogleCallback)
	mux.HandleFunc("POST /auth/logout", s.handleLogout)

	// Authenticated Owner Security Management & Vault Lock (Trash + Protected Folders)
	mux.HandleFunc("POST /api/auth/recovery-phrase/regenerate", s.requireAuth(s.handleRegenerateRecoveryPhrase))
	mux.HandleFunc("GET /api/auth/passkeys", s.requireAuth(s.handleListPasskeys))
	mux.HandleFunc("POST /api/auth/passkeys/register/begin", s.requireAuth(s.handleBeginPasskeyRegister))
	mux.HandleFunc("POST /api/auth/passkeys/register/finish", s.requireAuth(s.handleFinishPasskeyRegister))
	mux.HandleFunc("DELETE /api/auth/passkeys/{id}", s.requireAuth(s.handleDeletePasskey))
	mux.HandleFunc("POST /api/vault/unlock/passphrase", s.requireAuth(s.withRateLimit(s.authLimiter, s.handleVaultUnlockPassphrase)))
	mux.HandleFunc("POST /api/vault/unlock/passkey/begin", s.requireAuth(s.withRateLimit(s.authLimiter, s.handleVaultUnlockPasskeyBegin)))
	mux.HandleFunc("POST /api/vault/unlock/passkey/finish", s.requireAuth(s.withRateLimit(s.authLimiter, s.handleVaultUnlockPasskeyFinish)))
	mux.HandleFunc("POST /api/vault/lock", s.requireAuth(s.handleVaultLock))

	// Connected Storage Accounts (Multi-Account)
	mux.HandleFunc("GET /api/accounts", s.requireAuth(s.handleListAccounts))
	mux.HandleFunc("GET /api/accounts/connect/google", s.requireAuth(s.handleGoogleConnectDrive))
	mux.HandleFunc("DELETE /api/accounts/{id}", s.requireAuth(s.handleDeleteAccount))

	// Files, Search, Streaming & CRUD
	mux.HandleFunc("GET /api/analytics", s.requireAuth(s.handleAnalytics))
	mux.HandleFunc("GET /api/files", s.requireAuth(s.handleListFiles))
	mux.HandleFunc("GET /api/files/counts", s.requireAuth(s.handleFolderCounts))
	mux.HandleFunc("GET /api/files/folders", s.requireAuth(s.handleListFolders))
	mux.HandleFunc("GET /api/files/{id}", s.requireAuth(s.handleGetFile))
	mux.HandleFunc("GET /api/files/{id}/breadcrumbs", s.requireAuth(s.handleBreadcrumbs))
	mux.HandleFunc("GET /api/files/{id}/thumbnail", s.requireAuth(s.handleThumbnail))
	mux.HandleFunc("GET /api/files/{id}/stream", s.requireAuth(s.handleStreamFile))
	mux.HandleFunc("GET /api/files/{id}/download", s.requireAuth(s.handleDownloadFile))
	mux.HandleFunc("GET /api/files/{id}/preview", s.requireAuth(s.handleDocumentPreview))
	mux.HandleFunc("GET /api/search", s.requireAuth(s.handleSearchFiles))
	mux.HandleFunc("POST /api/folders", s.requireAuth(s.handleCreateFolder))
	mux.HandleFunc("POST /api/folders/ensure", s.requireAuth(s.handleEnsureFolder))
	mux.HandleFunc("PUT /api/folders/{id}/protect", s.requireAuth(s.handleSetFolderProtected))
	mux.HandleFunc("PATCH /api/files/{id}", s.requireAuth(s.handleUpdateFile))
	mux.HandleFunc("POST /api/files/copy", s.requireAuth(s.handleCopyFiles))
	mux.HandleFunc("DELETE /api/files/{id}", s.requireAuth(s.handleDeleteFile))
	mux.HandleFunc("POST /api/files/batch-delete", s.requireAuth(s.handleBatchDeleteFiles))
	mux.HandleFunc("POST /api/trash/empty", s.requireAuth(s.handleEmptyTrash))

	// 4MB Chunked Resumable Upload (100% direct browser -> Google Drive + persisted auto-resume)
	mux.HandleFunc("POST /api/uploads/check-conflicts", s.requireAuth(s.handleCheckUploadConflicts))
	mux.HandleFunc("POST /api/uploads/init", s.requireAuth(s.handleUploadInit))
	mux.HandleFunc("GET /api/uploads/{uploadId}/status", s.requireAuth(s.handleUploadStatus))
	mux.HandleFunc("PUT /api/uploads/{uploadId}/chunk", s.requireAuth(s.handleUploadChunk))
	mux.HandleFunc("POST /api/uploads/{uploadId}/complete", s.requireAuth(s.handleUploadComplete))
	mux.HandleFunc("DELETE /api/uploads/{uploadId}", s.requireAuth(s.handleUploadCancel))

	// Cloud Archive Compress (.zip), Extract & Inspect (.zip, .tar.gz, .tgz, .tar)
	mux.HandleFunc("POST /api/archive/compress", s.requireAuth(s.handleCompress))
	mux.HandleFunc("POST /api/archive/extract", s.requireAuth(s.handleExtract))
	mux.HandleFunc("GET /api/archive/{id}/inspect", s.requireAuth(s.handleInspectArchive))

	// Local Custom Tags
	mux.HandleFunc("GET /api/tags", s.requireAuth(s.handleListTags))
	mux.HandleFunc("POST /api/tags", s.requireAuth(s.handleCreateTag))
	mux.HandleFunc("DELETE /api/tags/{id}", s.requireAuth(s.handleDeleteTag))
	mux.HandleFunc("PUT /api/files/{id}/tags", s.requireAuth(s.handleSetFileTags))

	// Custom Share Links (Authenticated + Public)
	mux.HandleFunc("GET /api/shares", s.requireAuth(s.handleListShares))
	mux.HandleFunc("POST /api/shares", s.requireAuth(s.handleCreateShare))
	mux.HandleFunc("DELETE /api/shares/{id}", s.requireAuth(s.handleDeleteShare))
	mux.HandleFunc("GET /api/public/shares/{slug}", s.handlePublicShareMeta)
	mux.HandleFunc("POST /api/public/shares/{slug}/unlock", s.withRateLimit(s.authLimiter, s.handlePublicShareUnlock))
	mux.HandleFunc("GET /s/{slug}/stream", s.handlePublicShareStream)
	mux.HandleFunc("GET /s/{slug}/download", s.handlePublicShareDownload)
	mux.HandleFunc("GET /s/{slug}/thumbnail", s.handlePublicShareThumbnail)

	// Realtime Sync, SSE & Webhook
	mux.HandleFunc("POST /api/sync", s.requireAuth(s.handleManualSync))
	mux.HandleFunc("GET /api/events", s.requireAuth(s.handleSSEEvents))
	mux.HandleFunc("POST /api/webhook/gdrive", s.handleGDriveWebhook)

	// Folder Organizer (Move-only, user-configured model, preview -> approve -> apply)
	mux.HandleFunc("GET /api/organizer/config", s.requireAuth(s.handleGetOrganizerConfig))
	mux.HandleFunc("PUT /api/organizer/config", s.requireAuth(s.handleSaveOrganizerConfig))
	mux.HandleFunc("DELETE /api/organizer/config", s.requireAuth(s.handleDeleteOrganizerConfig))
	mux.HandleFunc("POST /api/organize/plan", s.requireAuth(s.handleOrganizePlan))
	mux.HandleFunc("POST /api/organize/apply", s.requireAuth(s.handleOrganizeApply))

	// WebDAV (macOS Finder / Windows Explorer native mount)
	mux.HandleFunc("GET /api/webdav", s.requireAuth(s.handleGetWebDAV))
	mux.HandleFunc("POST /api/webdav/generate", s.requireAuth(s.handleGenerateWebDAV))
	mux.HandleFunc("DELETE /api/webdav", s.requireAuth(s.handleDeleteWebDAV))
	if s.webdav != nil {
		mux.Handle("/webdav", s.webdav)
		mux.Handle("/webdav/", s.webdav)
	}

	// Production Embedded or Static Frontend SPA
	mux.Handle("/", s.spaHandler())

	return s.corsMiddleware(s.securityMiddleware(mux))
}

func (s *Server) spaHandler() http.Handler {
	var staticFS fs.FS = web.EmbeddedFS()
	if staticFS == nil && s.cfg.ServeStaticDir != "" {
		if info, err := os.Stat(s.cfg.ServeStaticDir); err == nil && info.IsDir() {
			staticFS = os.DirFS(s.cfg.ServeStaticDir)
		}
	}
	if staticFS == nil {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			writeJSON(w, http.StatusOK, map[string]string{
				"service": "lvn-drive-api",
				"note":    "Run Vite frontend dev server or build with -tags embedweb",
			})
		})
	}

	fileServer := http.FileServer(http.FS(staticFS))
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		cleanPath := strings.TrimPrefix(filepath.Clean(r.URL.Path), "/")
		if cleanPath == "" || cleanPath == "." {
			cleanPath = "index.html"
		}
		if f, err := staticFS.Open(cleanPath); err == nil {
			_ = f.Close()
			fileServer.ServeHTTP(w, r)
			return
		}
		// SPA fallback to index.html for client routes (e.g. /s/{slug}, /folder/{id}, /dashboard)
		indexBytes, err := fs.ReadFile(staticFS, "index.html")
		if err != nil {
			http.NotFound(w, r)
			return
		}
		htmlBody := string(indexBytes)
		// Inject Open Graph preview meta tags for WhatsApp / Telegram / iMessage on /s/{slug}
		if strings.HasPrefix(cleanPath, "s/") {
			slug := strings.TrimPrefix(cleanPath, "s/")
			if slug != "" && !strings.Contains(slug, "/") {
				if ogTags := s.buildShareOGTags(r.Context(), slug); ogTags != "" {
					htmlBody = strings.Replace(htmlBody, "</head>", ogTags+"\n  </head>", 1)
				}
			}
		}
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		_, _ = w.Write([]byte(htmlBody))
	})
}
