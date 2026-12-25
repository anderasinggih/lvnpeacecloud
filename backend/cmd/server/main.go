package main

import (
	"context"
	"errors"
	"log"
	"net/http"
	"os"
	"os/signal"
	"strings"
	"syscall"
	"time"

	"lvnpeace/backend/internal/api"
	"lvnpeace/backend/internal/archive"
	"lvnpeace/backend/internal/auth"
	"lvnpeace/backend/internal/config"
	"lvnpeace/backend/internal/db"
	"lvnpeace/backend/internal/gdrive"
	"lvnpeace/backend/internal/organizer"
	"lvnpeace/backend/internal/preview"
	"lvnpeace/backend/internal/realtime"
	"lvnpeace/backend/internal/semantic"
	"lvnpeace/backend/internal/webdav"
)

func main() {
	cfg, err := config.Load()
	if err != nil {
		log.Fatalf("[startup] %v", err)
	}

	database, err := db.Open(cfg)
	if err != nil {
		log.Fatalf("[startup] database error: %v", err)
	}
	defer database.Close()

	authSvc, err := auth.NewService(cfg, database)
	if err != nil {
		log.Fatalf("[startup] auth init error: %v", err)
	}

	broker := realtime.NewBroker()
	oauthMgr := gdrive.NewOAuthManager(cfg, database)
	driveProvider := gdrive.NewProvider(cfg, database, oauthMgr, broker)
	archiveSvc := archive.NewService(database, driveProvider, broker)
	previewSvc := preview.NewService(database, driveProvider)
	organizerSvc := organizer.NewService(cfg, database, driveProvider, broker)
	semanticSvc := semantic.NewService(cfg, database, driveProvider)
	webdavSvc := webdav.NewService(database, driveProvider)

	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer stop()

	driveProvider.StartScheduler(ctx)

	bindHost := strings.TrimSpace(os.Getenv("BIND_HOST"))
	srv := api.NewServer(cfg, database, authSvc, oauthMgr, driveProvider, archiveSvc, previewSvc, organizerSvc, semanticSvc, webdavSvc, broker)
	httpServer := &http.Server{
		Addr:              bindHost + ":" + cfg.Port,
		Handler:           srv.Handler(),
		ReadHeaderTimeout: 10 * time.Second,
	}

	go func() {
		log.Printf("[server] LVN Drive listening on http://%s:%s (sync=%s)", func() string {
			if bindHost != "" {
				return bindHost
			}
			return "localhost"
		}(), cfg.Port, cfg.SyncMode)
		if err := httpServer.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
			log.Fatalf("[server] listen error: %v", err)
		}
	}()

	<-ctx.Done()
	log.Println("[server] shutting down gracefully...")
	shutdownCtx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	_ = httpServer.Shutdown(shutdownCtx)
}
