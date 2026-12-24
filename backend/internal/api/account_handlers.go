package api

import (
	"net/http"
	"strconv"

	"lvnpeace/backend/internal/realtime"
)

func (s *Server) handleListAccounts(w http.ResponseWriter, r *http.Request) {
	accounts, err := s.db.ListAccounts(r.Context())
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"accounts": accounts})
}

func (s *Server) handleDeleteAccount(w http.ResponseWriter, r *http.Request) {
	id, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
	if err != nil {
		writeError(w, http.StatusBadRequest, "invalid account id")
		return
	}
	_ = s.provider.StopWebhook(r.Context(), id)
	if err := s.db.DeleteAccount(r.Context(), id); err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	s.broker.Publish(realtime.Event{Type: "accounts_updated", AccountID: id, Detail: "removed"})
	writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
}
