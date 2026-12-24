package api

import (
	"encoding/json"
	"net/http"

	"lvnpeace/backend/internal/organizer"
)

func (s *Server) handleGetOrganizerConfig(w http.ResponseWriter, r *http.Request) {
	cfg, err := s.organizer.GetConfig(r.Context())
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, cfg)
}

func (s *Server) handleSaveOrganizerConfig(w http.ResponseWriter, r *http.Request) {
	var body struct {
		APIKey   string `json:"apiKey"`
		Model    string `json:"model"`
		Endpoint string `json:"endpoint"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeError(w, http.StatusBadRequest, "invalid payload")
		return
	}
	cfg, err := s.organizer.SaveConfig(r.Context(), body.APIKey, body.Model, body.Endpoint)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, cfg)
}

func (s *Server) handleDeleteOrganizerConfig(w http.ResponseWriter, r *http.Request) {
	if err := s.organizer.ClearConfig(r.Context()); err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
}

func (s *Server) handleOrganizePlan(w http.ResponseWriter, r *http.Request) {
	accountID, err := s.resolveAccountID(r)
	if err != nil || accountID == 0 {
		writeError(w, http.StatusBadRequest, "account required")
		return
	}
	var body struct {
		FolderID    string `json:"folderId"`
		Instruction string `json:"instruction"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeError(w, http.StatusBadRequest, "invalid payload")
		return
	}
	if !s.requireVaultForItem(w, r, accountID, body.FolderID) {
		return
	}
	plan, err := s.organizer.Plan(r.Context(), accountID, body.FolderID, body.Instruction)
	if err != nil {
		writeError(w, http.StatusBadGateway, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, plan)
}

func (s *Server) handleOrganizeApply(w http.ResponseWriter, r *http.Request) {
	accountID, err := s.resolveAccountID(r)
	if err != nil || accountID == 0 {
		writeError(w, http.StatusBadRequest, "account required")
		return
	}
	var body struct {
		FolderID string                `json:"folderId"`
		Moves    []organizer.ApplyMove `json:"moves"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil || len(body.Moves) == 0 {
		writeError(w, http.StatusBadRequest, "moves are required")
		return
	}
	if !s.requireVaultForItem(w, r, accountID, body.FolderID) {
		return
	}
	res, err := s.organizer.Apply(r.Context(), accountID, body.FolderID, body.Moves)
	if err != nil {
		writeError(w, http.StatusBadGateway, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, res)
}
