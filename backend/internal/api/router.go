package api

import (
	"io/fs"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"lvnpeace/backend/internal/archive"
	"lvnpeace/backend/internal/auth"
	"lvnpeace/backend/internal/config"
	"lvnpeace/backend/internal/db"
	"lvnpeace/backend/internal/gdrive"
	"lvnpeace/backend/internal/organizer"
	"lvnpeace/backend/internal/preview"
	"lvnpeace/backend/internal/realtime"
	"lvnpeace/backend/internal/semantic"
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
	semantic    *semantic.Service
	webdav      *webdav.Service
	broker         *realtime.Broker
	authLimiter    *ipRateLimiter
	sessionTouches sync.Map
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
	semanticSvc *semantic.Service,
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
		semantic:    semanticSvc,
		webdav:      webdavSvc,
		broker:      broker,
		authLimiter: newIPRateLimiter(10, time.Minute),
	}
}

func (s *Server) Handler() http.Handler {
	mux := http.NewServeMux()

	mux.HandleFunc("GET /health", func(w http.ResponseWriter, r *http.Request) {
		writeJSON(w, http.StatusOK, map[string]string{"status": "ok"})
	})

	mux.HandleFunc("GET /auth/status", s.handleAuthStatus)
	mux.HandleFunc("POST /auth/setup", s.withRateLimit(s.authLimiter, s.handleAuthSetup))
	mux.HandleFunc("POST /auth/passphrase", s.withRateLimit(s.authLimiter, s.handlePassphraseLogin))
	mux.HandleFunc("POST /auth/passkey/login/begin", s.withRateLimit(s.authLimiter, s.handleBeginPasskeyLogin))
	mux.HandleFunc("POST /auth/passkey/login/finish", s.withRateLimit(s.authLimiter, s.handleFinishPasskeyLogin))
	mux.HandleFunc("GET /auth/google/login", s.handleGoogleOwnerLogin)
	mux.HandleFunc("GET /auth/google/callback", s.handleGoogleCallback)
	mux.HandleFunc("POST /auth/logout", s.handleLogout)

	mux.HandleFunc("POST /api/auth/recovery-phrase/regenerate", s.requireOwner(s.handleRegenerateRecoveryPhrase))
	mux.HandleFunc("PUT /api/auth/preferences", s.requireAuth(s.handleUpdatePreferences))
	mux.HandleFunc("GET /api/auth/passkeys", s.requireAuth(s.handleListPasskeys))
	mux.HandleFunc("POST /api/auth/passkeys/register/begin", s.requireAuth(s.handleBeginPasskeyRegister))
	mux.HandleFunc("POST /api/auth/passkeys/register/finish", s.requireAuth(s.handleFinishPasskeyRegister))
	mux.HandleFunc("DELETE /api/auth/passkeys/{id}", s.requireAuth(s.handleDeletePasskey))
	mux.HandleFunc("POST /api/vault/unlock/passphrase", s.requireOwner(s.withRateLimit(s.authLimiter, s.handleVaultUnlockPassphrase)))
	mux.HandleFunc("POST /api/vault/unlock/passkey/begin", s.requireOwner(s.withRateLimit(s.authLimiter, s.handleVaultUnlockPasskeyBegin)))
	mux.HandleFunc("POST /api/vault/unlock/passkey/finish", s.requireOwner(s.withRateLimit(s.authLimiter, s.handleVaultUnlockPasskeyFinish)))
	mux.HandleFunc("POST /api/vault/lock", s.requireOwner(s.handleVaultLock))

	mux.HandleFunc("GET /api/members", s.requireOwner(s.handleListMembers))
	mux.HandleFunc("POST /api/members", s.requireOwner(s.handleCreateMember))
	mux.HandleFunc("PATCH /api/members/{id}", s.requireOwner(s.handleUpdateMember))
	mux.HandleFunc("DELETE /api/members/{id}", s.requireOwner(s.handleDeleteMember))

	mux.HandleFunc("GET /api/accounts", s.requireAuth(s.handleListAccounts))
	mux.HandleFunc("GET /api/accounts/connect/google", s.requireOwner(s.handleGoogleConnectDrive))
	mux.HandleFunc("PUT /api/accounts/{id}/auto-clean-trash", s.requireOwner(s.handleUpdateAutoCleanTrash))
	mux.HandleFunc("DELETE /api/accounts/{id}", s.requireOwner(s.handleDeleteAccount))

	mux.HandleFunc("GET /api/security/sessions", s.requireOwner(s.handleListSessions))
	mux.HandleFunc("DELETE /api/security/sessions/{id}", s.requireOwner(s.handleRevokeSession))
	mux.HandleFunc("GET /api/security/audit", s.requireOwner(s.handleListAuditLogs))

	mux.HandleFunc("GET /api/analytics", s.requireOwner(s.handleAnalytics))
	mux.HandleFunc("POST /api/analytics/duplicates/trash", s.requireOwner(s.handleTrashDuplicates))
	mux.HandleFunc("POST /api/analytics/screenshots/trash", s.requireOwner(s.handleTrashOldScreenshots))
	mux.HandleFunc("POST /api/analytics/bursts/dismiss", s.requireOwner(s.handleDismissBurst))
	mux.HandleFunc("GET /api/semantic/status", s.requireOwner(s.handleSemanticStatus))
	mux.HandleFunc("POST /api/semantic/reindex", s.requireOwner(s.handleSemanticReindex))
	mux.HandleFunc("DELETE /api/semantic/index", s.requireOwner(s.handleSemanticClear))
	mux.HandleFunc("GET /api/photos/people", s.requireOwner(s.handleListPeople))
	mux.HandleFunc("POST /api/photos/people/batch", s.requireOwner(s.handleUpsertFaceBatch))
	mux.HandleFunc("PATCH /api/photos/people/{id}", s.requireOwner(s.handleRenamePerson))
	mux.HandleFunc("POST /api/photos/people/merge", s.requireOwner(s.handleMergePeople))
	mux.HandleFunc("POST /api/photos/people/dismiss-pair", s.requireOwner(s.handleDismissPersonPair))
	mux.HandleFunc("DELETE /api/photos/people/{id}", s.requireOwner(s.handleDeletePerson))
	mux.HandleFunc("DELETE /api/photos/people", s.requireOwner(s.handleResetFaceScan))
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
	mux.HandleFunc("PUT /api/folders/{id}/protect", s.requireOwner(s.handleSetFolderProtected))
	mux.HandleFunc("PATCH /api/files/{id}", s.requireAuth(s.handleUpdateFile))
	mux.HandleFunc("PUT /api/files/{id}/ocr", s.requireAuth(s.handleUpdateFileOCR))
	mux.HandleFunc("POST /api/files/copy", s.requireAuth(s.handleCopyFiles))
	mux.HandleFunc("DELETE /api/files/{id}", s.requireOwner(s.handleDeleteFile))
	mux.HandleFunc("POST /api/files/batch-delete", s.requireOwner(s.handleBatchDeleteFiles))
	mux.HandleFunc("POST /api/files/batch-trash", s.requireAuth(s.handleBatchTrashFiles))
	mux.HandleFunc("POST /api/files/batch-rename", s.requireAuth(s.handleBatchRenameFiles))
	mux.HandleFunc("POST /api/trash/empty", s.requireOwner(s.handleEmptyTrash))

	mux.HandleFunc("POST /api/uploads/check-conflicts", s.requireAuth(s.handleCheckUploadConflicts))
	mux.HandleFunc("POST /api/uploads/init", s.requireAuth(s.handleUploadInit))
	mux.HandleFunc("GET /api/uploads/{uploadId}/status", s.requireAuth(s.handleUploadStatus))
	mux.HandleFunc("PUT /api/uploads/{uploadId}/chunk", s.requireAuth(s.handleUploadChunk))
	mux.HandleFunc("POST /api/uploads/{uploadId}/complete", s.requireAuth(s.handleUploadComplete))
	mux.HandleFunc("DELETE /api/uploads/{uploadId}", s.requireAuth(s.handleUploadCancel))

	mux.HandleFunc("POST /api/archive/compress", s.requireAuth(s.handleCompress))
	mux.HandleFunc("POST /api/archive/extract", s.requireAuth(s.handleExtract))
	mux.HandleFunc("GET /api/archive/{id}/inspect", s.requireAuth(s.handleInspectArchive))

	mux.HandleFunc("GET /api/tags", s.requireAuth(s.handleListTags))
	mux.HandleFunc("POST /api/tags", s.requireOwner(s.handleCreateTag))
	mux.HandleFunc("DELETE /api/tags/{id}", s.requireOwner(s.handleDeleteTag))
	mux.HandleFunc("PUT /api/files/{id}/tags", s.requireAuth(s.handleSetFileTags))

	mux.HandleFunc("GET /api/shares", s.requireOwner(s.handleListShares))
	mux.HandleFunc("POST /api/shares", s.requireAuth(s.handleCreateShare))
	mux.HandleFunc("DELETE /api/shares/{id}", s.requireOwner(s.handleDeleteShare))
	mux.HandleFunc("GET /api/public/shares/{slug}", s.handlePublicShareMeta)
	mux.HandleFunc("POST /api/public/shares/{slug}/unlock", s.withRateLimit(s.authLimiter, s.handlePublicShareUnlock))
	mux.HandleFunc("GET /s/{slug}/stream", s.handlePublicShareStream)
	mux.HandleFunc("GET /s/{slug}/download", s.handlePublicShareDownload)
	mux.HandleFunc("GET /s/{slug}/thumbnail", s.handlePublicShareThumbnail)

	mux.HandleFunc("POST /api/sync", s.requireOwner(s.handleManualSync))
	mux.HandleFunc("GET /api/events", s.requireAuth(s.handleSSEEvents))
	mux.HandleFunc("POST /api/webhook/gdrive", s.handleGDriveWebhook)

	mux.HandleFunc("GET /api/organizer/config", s.requireOwner(s.handleGetOrganizerConfig))
	mux.HandleFunc("PUT /api/organizer/config", s.requireOwner(s.handleSaveOrganizerConfig))
	mux.HandleFunc("DELETE /api/organizer/config", s.requireOwner(s.handleDeleteOrganizerConfig))
	mux.HandleFunc("POST /api/organize/plan", s.requireOwner(s.handleOrganizePlan))
	mux.HandleFunc("POST /api/organize/apply", s.requireOwner(s.handleOrganizeApply))

	mux.HandleFunc("GET /api/webdav", s.requireOwner(s.handleGetWebDAV))
	mux.HandleFunc("POST /api/webdav/generate", s.requireOwner(s.handleGenerateWebDAV))
	mux.HandleFunc("DELETE /api/webdav", s.requireOwner(s.handleDeleteWebDAV))
	if s.webdav != nil {
		mux.Handle("/webdav", s.webdav)
		mux.Handle("/webdav/", s.webdav)
	}

	mux.HandleFunc("GET /api/shortcut", s.requireOwner(s.handleGetShortcut))
	mux.HandleFunc("POST /api/shortcut/generate", s.requireOwner(s.handleGenerateShortcut))
	mux.HandleFunc("PATCH /api/shortcut", s.requireOwner(s.handleUpdateShortcut))
	mux.HandleFunc("DELETE /api/shortcut", s.requireOwner(s.handleDeleteShortcut))
	mux.HandleFunc("GET /api/shortcut/transfers", s.requireOwner(s.handleListShortcutTransfers))
	mux.HandleFunc("DELETE /api/shortcut/transfers/{id}", s.requireOwner(s.handleDeleteShortcutTransfer))
	mux.HandleFunc("DELETE /api/shortcut/transfers", s.requireOwner(s.handleClearShortcutTransfers))
	mux.HandleFunc("POST /api/shortcut/upload", s.handleShortcutUpload)
	mux.HandleFunc("POST /api/shortcut/init", s.handleShortcutDirectInit)
	mux.HandleFunc("POST /api/shortcut/complete", s.handleShortcutDirectComplete)

	mux.Handle("/", s.spaHandler())

	return s.corsMiddleware(s.securityMiddleware(s.gzipMiddleware(mux)))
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

		indexBytes, err := fs.ReadFile(staticFS, "index.html")
		if err != nil {
			http.NotFound(w, r)
			return
		}
		htmlBody := string(indexBytes)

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
