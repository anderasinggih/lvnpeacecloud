package api

import (
	"encoding/json"
	"errors"
	"net/http"
	"strconv"

	"lvnpeace/backend/internal/db"
)

func (s *Server) handleListPeople(w http.ResponseWriter, r *http.Request) {
	accountID, err := s.resolveAccountID(r)
	if err != nil || accountID == 0 {
		writeJSON(w, http.StatusOK, map[string]any{"people": []any{}, "suggestions": []any{}, "scannedFileIds": []any{}})
		return
	}
	vaultUnlocked := s.auth.Sessions().VerifyVaultUnlock(r)
	summary, err := s.db.ListPeople(r.Context(), accountID, vaultUnlocked)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, summary)
}

func (s *Server) handleUpsertFaceBatch(w http.ResponseWriter, r *http.Request) {
	accountID, err := s.resolveAccountID(r)
	if err != nil || accountID == 0 {
		writeError(w, http.StatusBadRequest, "account required")
		return
	}
	var body struct {
		Items []db.FileFaceBatchItem `json:"items"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeError(w, http.StatusBadRequest, "invalid payload")
		return
	}
	stored, err := s.db.UpsertFaceBatch(r.Context(), accountID, body.Items)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "facesStored": stored})
}

func (s *Server) handleRenamePerson(w http.ResponseWriter, r *http.Request) {
	accountID, err := s.resolveAccountID(r)
	if err != nil || accountID == 0 {
		writeError(w, http.StatusBadRequest, "account required")
		return
	}
	clusterID, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
	if err != nil || clusterID <= 0 {
		writeError(w, http.StatusBadRequest, "invalid person id")
		return
	}
	var body struct {
		Name string `json:"name"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeError(w, http.StatusBadRequest, "invalid payload")
		return
	}
	if err := s.db.RenamePersonCluster(r.Context(), accountID, clusterID, body.Name); err != nil {
		if errors.Is(err, db.ErrNotFound) {
			writeError(w, http.StatusNotFound, "person not found")
			return
		}
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
}

func (s *Server) handleMergePeople(w http.ResponseWriter, r *http.Request) {
	accountID, err := s.resolveAccountID(r)
	if err != nil || accountID == 0 {
		writeError(w, http.StatusBadRequest, "account required")
		return
	}
	var body struct {
		SourceID int64 `json:"sourceId"`
		TargetID int64 `json:"targetId"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil || body.SourceID <= 0 || body.TargetID <= 0 {
		writeError(w, http.StatusBadRequest, "sourceId and targetId required")
		return
	}
	if err := s.db.MergePersonClusters(r.Context(), accountID, body.SourceID, body.TargetID); err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
}

func (s *Server) handleDismissPersonPair(w http.ResponseWriter, r *http.Request) {
	accountID, err := s.resolveAccountID(r)
	if err != nil || accountID == 0 {
		writeError(w, http.StatusBadRequest, "account required")
		return
	}
	var body struct {
		ClusterA int64 `json:"clusterA"`
		ClusterB int64 `json:"clusterB"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil || body.ClusterA <= 0 || body.ClusterB <= 0 {
		writeError(w, http.StatusBadRequest, "clusterA and clusterB required")
		return
	}
	if err := s.db.DismissPersonPair(r.Context(), accountID, body.ClusterA, body.ClusterB); err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
}

func (s *Server) handleDeletePerson(w http.ResponseWriter, r *http.Request) {
	accountID, err := s.resolveAccountID(r)
	if err != nil || accountID == 0 {
		writeError(w, http.StatusBadRequest, "account required")
		return
	}
	clusterID, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
	if err != nil || clusterID <= 0 {
		writeError(w, http.StatusBadRequest, "invalid person id")
		return
	}
	if err := s.db.DeletePersonCluster(r.Context(), accountID, clusterID); err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
}

func (s *Server) handleResetFaceScan(w http.ResponseWriter, r *http.Request) {
	accountID, err := s.resolveAccountID(r)
	if err != nil || accountID == 0 {
		writeError(w, http.StatusBadRequest, "account required")
		return
	}
	if err := s.db.ResetFaceScan(r.Context(), accountID); err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
}
