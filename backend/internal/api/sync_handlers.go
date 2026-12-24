package api

import (
	"context"
	"crypto/subtle"
	"fmt"
	"net/http"
	"time"
)

func (s *Server) handleManualSync(w http.ResponseWriter, r *http.Request) {
	accountID, err := s.resolveAccountID(r)
	if err != nil || accountID == 0 {
		writeError(w, http.StatusBadRequest, "no connected storage account")
		return
	}
	full := r.URL.Query().Get("full") == "true"
	go func() {
		ctx := context.Background()
		if full {
			_ = s.provider.FullSync(ctx, accountID)
		} else {
			_ = s.provider.DeltaSync(ctx, accountID)
		}
	}()
	writeJSON(w, http.StatusAccepted, map[string]any{"started": true, "full": full})
}

func (s *Server) handleSSEEvents(w http.ResponseWriter, r *http.Request) {
	flusher, ok := w.(http.Flusher)
	if !ok {
		writeError(w, http.StatusInternalServerError, "streaming unsupported")
		return
	}
	w.Header().Set("Content-Type", "text/event-stream")
	w.Header().Set("Cache-Control", "no-cache")
	w.Header().Set("Connection", "keep-alive")
	w.Header().Set("X-Accel-Buffering", "no")

	ch, cancel := s.broker.Subscribe()
	defer cancel()

	fmt.Fprintf(w, ": connected\n\n")
	flusher.Flush()

	ping := time.NewTicker(25 * time.Second)
	defer ping.Stop()

	for {
		select {
		case <-r.Context().Done():
			return
		case <-ping.C:
			fmt.Fprintf(w, ": ping\n\n")
			flusher.Flush()
		case payload, open := <-ch:
			if !open {
				return
			}
			fmt.Fprintf(w, "data: %s\n\n", payload)
			flusher.Flush()
		}
	}
}

func (s *Server) handleGDriveWebhook(w http.ResponseWriter, r *http.Request) {
	if s.cfg.WebhookSecret == "" {
		writeError(w, http.StatusNotFound, "webhook mode not enabled")
		return
	}
	gotToken := r.Header.Get("X-Goog-Channel-Token")
	if subtle.ConstantTimeCompare([]byte(gotToken), []byte(s.cfg.WebhookSecret)) != 1 {
		writeError(w, http.StatusUnauthorized, "invalid webhook token")
		return
	}

	channelID := r.Header.Get("X-Goog-Channel-ID")
	resourceState := r.Header.Get("X-Goog-Resource-State")
	w.WriteHeader(http.StatusOK)

	if resourceState == "sync" || channelID == "" {
		return
	}

	go func(chID string) {
		ctx := context.Background()
		acc, err := s.db.GetAccountByWebhookChannel(ctx, chID)
		if err != nil {
			return
		}
		_ = s.provider.DeltaSync(ctx, acc.ID)
	}(channelID)
}
