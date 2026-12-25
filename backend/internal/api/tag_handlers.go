package api

import (
	"encoding/json"
	"net/http"
	"strconv"
	"strings"
)

func (s *Server) handleListTags(w http.ResponseWriter, r *http.Request) {
	accountID, err := s.resolveAccountID(r)
	if err != nil || accountID == 0 {
		writeJSON(w, http.StatusOK, map[string]any{"tags": []any{}})
		return
	}
	scopeRootID := ""
	if m, isSandbox := s.isSandboxMember(r); isSandbox {
		scopeRootID = m.HomeFolderID
	}
	tags, err := s.db.ListTagsScoped(r.Context(), accountID, scopeRootID)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"tags": tags})
}

func (s *Server) handleCreateTag(w http.ResponseWriter, r *http.Request) {
	accountID, err := s.resolveAccountID(r)
	if err != nil || accountID == 0 {
		writeError(w, http.StatusBadRequest, "account required")
		return
	}
	var body struct {
		Name  string `json:"name"`
		Color string `json:"color"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil || strings.TrimSpace(body.Name) == "" {
		writeError(w, http.StatusBadRequest, "tag name is required")
		return
	}
	tag, err := s.db.CreateTag(r.Context(), accountID, body.Name, body.Color)
	if err != nil {
		writeError(w, http.StatusConflict, err.Error())
		return
	}
	writeJSON(w, http.StatusCreated, tag)
}

func (s *Server) handleDeleteTag(w http.ResponseWriter, r *http.Request) {
	accountID, err := s.resolveAccountID(r)
	if err != nil || accountID == 0 {
		writeError(w, http.StatusBadRequest, "account required")
		return
	}
	id, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
	if err != nil {
		writeError(w, http.StatusBadRequest, "invalid tag id")
		return
	}
	if err := s.db.DeleteTag(r.Context(), accountID, id); err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
}

func (s *Server) handleSetFileTags(w http.ResponseWriter, r *http.Request) {
	accountID, err := s.resolveAccountID(r)
	if err != nil || accountID == 0 {
		writeError(w, http.StatusBadRequest, "account required")
		return
	}
	fileID := r.PathValue("id")
	if !s.canMutateItem(w, r, accountID, fileID, false) {
		return
	}
	var body struct {
		TagIDs []int64 `json:"tagIds"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeError(w, http.StatusBadRequest, "invalid tagIds payload")
		return
	}
	if err := s.db.SetFileTags(r.Context(), accountID, fileID, body.TagIDs); err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
}
