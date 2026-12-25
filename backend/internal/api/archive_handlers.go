package api

import (
	"encoding/json"
	"net/http"

	"lvnpeace/backend/internal/archive"
)

func (s *Server) handleCompress(w http.ResponseWriter, r *http.Request) {
	accountID, err := s.resolveAccountID(r)
	if err != nil || accountID == 0 {
		writeError(w, http.StatusBadRequest, "account required")
		return
	}
	var req archive.CompressRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid compress payload")
		return
	}
	resolvedParent, ok := s.canWriteFolder(w, r, accountID, req.ParentID)
	if !ok {
		return
	}
	req.ParentID = resolvedParent
	for _, id := range req.FileIDs {
		if !s.canReadItem(w, r, accountID, id) {
			return
		}
	}
	rec, err := s.archive.Compress(r.Context(), accountID, req)
	if err != nil {
		writeError(w, http.StatusBadGateway, err.Error())
		return
	}
	writeJSON(w, http.StatusCreated, rec)
}

func (s *Server) handleExtract(w http.ResponseWriter, r *http.Request) {
	accountID, err := s.resolveAccountID(r)
	if err != nil || accountID == 0 {
		writeError(w, http.StatusBadRequest, "account required")
		return
	}
	var req archive.ExtractRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil || req.FileID == "" {
		writeError(w, http.StatusBadRequest, "fileId is required")
		return
	}
	if !s.canReadItem(w, r, accountID, req.FileID) {
		return
	}
	resolvedDest, ok := s.canWriteFolder(w, r, accountID, req.DestinationParentID)
	if !ok {
		return
	}
	req.DestinationParentID = resolvedDest

	if !req.CreateSubfolder {
		req.CreateSubfolder = true
	}
	res, err := s.archive.Extract(r.Context(), accountID, req)
	if err != nil {
		writeError(w, http.StatusBadGateway, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, res)
}

func (s *Server) handleInspectArchive(w http.ResponseWriter, r *http.Request) {
	accountID, err := s.resolveAccountID(r)
	if err != nil || accountID == 0 {
		writeError(w, http.StatusBadRequest, "account required")
		return
	}
	fileID := r.PathValue("id")
	if !s.canReadItem(w, r, accountID, fileID) {
		return
	}
	res, err := s.archive.Inspect(r.Context(), accountID, fileID)
	if err != nil {
		writeError(w, http.StatusUnprocessableEntity, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, res)
}
