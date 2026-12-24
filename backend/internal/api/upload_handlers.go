package api

import (
	"encoding/json"
	"log"
	"net/http"
	"strings"

	"lvnpeace/backend/internal/storage"
)

func (s *Server) handleUploadInit(w http.ResponseWriter, r *http.Request) {
	accountID, err := s.resolveAccountID(r)
	if err != nil || accountID == 0 {
		writeError(w, http.StatusBadRequest, "account required")
		return
	}
	var req storage.UploadInitRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil || strings.TrimSpace(req.Name) == "" {
		writeError(w, http.StatusBadRequest, "file name is required")
		return
	}
	if !s.requireVaultForItem(w, r, accountID, req.ParentID) {
		return
	}
	uploadID, err := s.provider.InitUpload(r.Context(), accountID, req)
	if err != nil {
		log.Printf("[upload] init error (%s): %v", req.Name, err)
		writeError(w, http.StatusBadGateway, err.Error())
		return
	}
	writeJSON(w, http.StatusCreated, map[string]string{"uploadId": uploadID})
}

func (s *Server) handleUploadStatus(w http.ResponseWriter, r *http.Request) {
	uploadID := r.PathValue("uploadId")
	status, err := s.provider.QueryUploadStatus(r.Context(), uploadID)
	if err != nil {
		log.Printf("[upload] status error (%s): %v", uploadID, err)
		writeError(w, http.StatusBadGateway, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, status)
}

func (s *Server) handleUploadChunk(w http.ResponseWriter, r *http.Request) {
	uploadID := r.PathValue("uploadId")
	res, err := s.provider.UploadChunk(r.Context(), uploadID, r.Header.Get("Content-Range"), r.Body, r.ContentLength)
	if err != nil {
		log.Printf("[upload] chunk error (%s): %v", uploadID, err)
		writeError(w, http.StatusBadGateway, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, res)
}

func (s *Server) handleUploadCancel(w http.ResponseWriter, r *http.Request) {
	s.provider.CancelUpload(r.PathValue("uploadId"))
	writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
}
