package api

import (
	"encoding/json"
	"net/http"
)

func (s *Server) handleSemanticStatus(w http.ResponseWriter, r *http.Request) {
	accountID, err := s.resolveAccountID(r)
	if err != nil || accountID == 0 {
		writeJSON(w, http.StatusOK, map[string]any{
			"configured":    false,
			"indexing":      false,
			"totalFiles":    0,
			"indexedFiles":  0,
			"visualIndexed": 0,
		})
		return
	}
	rep, err := s.semantic.Status(r.Context(), accountID)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, rep)
}

func (s *Server) handleSemanticReindex(w http.ResponseWriter, r *http.Request) {
	accountID, err := s.resolveAccountID(r)
	if err != nil || accountID == 0 {
		writeError(w, http.StatusBadRequest, "account required")
		return
	}
	var body struct {
		IncludeVisual bool `json:"includeVisual"`
	}
	_ = json.NewDecoder(r.Body).Decode(&body)
	started := s.semantic.StartReindex(accountID, body.IncludeVisual)
	writeJSON(w, http.StatusAccepted, map[string]any{"started": started})
}

func (s *Server) handleSemanticClear(w http.ResponseWriter, r *http.Request) {
	accountID, err := s.resolveAccountID(r)
	if err != nil || accountID == 0 {
		writeError(w, http.StatusBadRequest, "account required")
		return
	}
	if err := s.semantic.Clear(r.Context(), accountID); err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
}
