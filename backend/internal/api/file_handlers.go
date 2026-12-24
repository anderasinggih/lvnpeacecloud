package api

import (
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strconv"
	"strings"

	"lvnpeace/backend/internal/db"
	"lvnpeace/backend/internal/storage"
)

func (s *Server) handleListFiles(w http.ResponseWriter, r *http.Request) {
	accountID, err := s.resolveAccountID(r)
	if err != nil || accountID == 0 {
		writeJSON(w, http.StatusOK, map[string]any{"files": []any{}})
		return
	}
	acc, err := s.db.GetAccount(r.Context(), accountID)
	if err != nil {
		writeError(w, http.StatusNotFound, "account not found")
		return
	}
	q := r.URL.Query()
	tagID, _ := strconv.ParseInt(q.Get("tagId"), 10, 64)
	limit, _ := strconv.Atoi(q.Get("limit"))
	offset, _ := strconv.Atoi(q.Get("offset"))

	items, err := s.db.ListFiles(r.Context(), db.ListFilesParams{
		AccountID: accountID,
		ParentID:  q.Get("parentId"),
		RootID:    acc.RootFolderID,
		Section:   q.Get("section"),
		FileType:  q.Get("type"),
		TagID:     tagID,
		SortBy:    q.Get("sortBy"),
		SortDir:   q.Get("sortDir"),
		Limit:     limit,
		Offset:    offset,
	})
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"files": items})
}

func (s *Server) handleFolderCounts(w http.ResponseWriter, r *http.Request) {
	accountID, err := s.resolveAccountID(r)
	if err != nil || accountID == 0 {
		writeJSON(w, http.StatusOK, map[string]int{"all": 0, "recent": 0, "starred": 0, "shares": 0, "trash": 0})
		return
	}
	counts, err := s.db.GetFolderCounts(r.Context(), accountID)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, counts)
}

func (s *Server) handleListFolders(w http.ResponseWriter, r *http.Request) {
	accountID, err := s.resolveAccountID(r)
	if err != nil || accountID == 0 {
		writeJSON(w, http.StatusOK, map[string]any{"folders": []any{}})
		return
	}
	folders, err := s.db.ListFolders(r.Context(), accountID)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"folders": folders})
}

func (s *Server) handleSearchFiles(w http.ResponseWriter, r *http.Request) {
	accountID, err := s.resolveAccountID(r)
	if err != nil || accountID == 0 {
		writeJSON(w, http.StatusOK, map[string]any{"files": []any{}, "mode": "empty"})
		return
	}
	q := r.URL.Query()
	limit, _ := strconv.Atoi(q.Get("limit"))
	items, mode, err := s.db.SearchFiles(r.Context(), accountID, q.Get("q"), q.Get("type"), limit)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"files": items, "mode": mode})
}

func (s *Server) handleGetFile(w http.ResponseWriter, r *http.Request) {
	accountID, err := s.resolveAccountID(r)
	if err != nil || accountID == 0 {
		writeError(w, http.StatusBadRequest, "account required")
		return
	}
	f, err := s.db.GetFile(r.Context(), accountID, r.PathValue("id"))
	if errors.Is(err, db.ErrNotFound) {
		writeError(w, http.StatusNotFound, "file not found")
		return
	}
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, f)
}

func (s *Server) handleBreadcrumbs(w http.ResponseWriter, r *http.Request) {
	accountID, err := s.resolveAccountID(r)
	if err != nil || accountID == 0 {
		writeJSON(w, http.StatusOK, map[string]any{"breadcrumbs": []any{}})
		return
	}
	acc, err := s.db.GetAccount(r.Context(), accountID)
	if err != nil {
		writeError(w, http.StatusNotFound, "account not found")
		return
	}
	crumbs, err := s.db.GetBreadcrumbs(r.Context(), accountID, acc.RootFolderID, r.PathValue("id"))
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"breadcrumbs": crumbs})
}

func (s *Server) handleCreateFolder(w http.ResponseWriter, r *http.Request) {
	accountID, err := s.resolveAccountID(r)
	if err != nil || accountID == 0 {
		writeError(w, http.StatusBadRequest, "account required")
		return
	}
	var body struct {
		Name     string `json:"name"`
		ParentID string `json:"parentId"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil || strings.TrimSpace(body.Name) == "" {
		writeError(w, http.StatusBadRequest, "folder name is required")
		return
	}
	rec, err := s.provider.CreateFolder(r.Context(), accountID, body.ParentID, body.Name)
	if err != nil {
		writeError(w, http.StatusBadGateway, err.Error())
		return
	}
	writeJSON(w, http.StatusCreated, rec)
}

func (s *Server) handleUpdateFile(w http.ResponseWriter, r *http.Request) {
	accountID, err := s.resolveAccountID(r)
	if err != nil || accountID == 0 {
		writeError(w, http.StatusBadRequest, "account required")
		return
	}
	var patch storage.UpdatePatch
	if err := json.NewDecoder(r.Body).Decode(&patch); err != nil {
		writeError(w, http.StatusBadRequest, "invalid patch payload")
		return
	}
	rec, err := s.provider.UpdateFile(r.Context(), accountID, r.PathValue("id"), patch)
	if err != nil {
		writeError(w, http.StatusBadGateway, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, rec)
}

func (s *Server) handleDeleteFile(w http.ResponseWriter, r *http.Request) {
	accountID, err := s.resolveAccountID(r)
	if err != nil || accountID == 0 {
		writeError(w, http.StatusBadRequest, "account required")
		return
	}
	if err := s.provider.DeleteFile(r.Context(), accountID, r.PathValue("id")); err != nil {
		writeError(w, http.StatusBadGateway, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
}

func (s *Server) handleThumbnail(w http.ResponseWriter, r *http.Request) {
	accountID, err := s.resolveAccountID(r)
	if err != nil || accountID == 0 {
		http.NotFound(w, r)
		return
	}
	path, ct, err := s.provider.FetchThumbnail(r.Context(), accountID, r.PathValue("id"))
	if err != nil {
		http.NotFound(w, r)
		return
	}
	w.Header().Set("Content-Type", ct)
	w.Header().Set("Cache-Control", "private, max-age=86400")
	http.ServeFile(w, r, path)
}

func (s *Server) handleStreamFile(w http.ResponseWriter, r *http.Request) {
	accountID, err := s.resolveAccountID(r)
	if err != nil || accountID == 0 {
		writeError(w, http.StatusBadRequest, "account required")
		return
	}
	s.proxyStream(w, r, accountID, r.PathValue("id"), false)
}

func (s *Server) handleDownloadFile(w http.ResponseWriter, r *http.Request) {
	accountID, err := s.resolveAccountID(r)
	if err != nil || accountID == 0 {
		writeError(w, http.StatusBadRequest, "account required")
		return
	}
	s.proxyStream(w, r, accountID, r.PathValue("id"), true)
}

func (s *Server) proxyStream(w http.ResponseWriter, r *http.Request, accountID int64, fileID string, asAttachment bool) {
	meta, err := s.db.GetFile(r.Context(), accountID, fileID)
	if err != nil {
		writeError(w, http.StatusNotFound, "file not found")
		return
	}
	stream, err := s.provider.StreamFile(r.Context(), accountID, fileID, r.Header.Get("Range"))
	if err != nil {
		writeError(w, http.StatusBadGateway, err.Error())
		return
	}
	defer stream.Body.Close()

	ct := stream.ContentType
	if ct == "" {
		ct = meta.MimeType
	}
	if ct != "" {
		w.Header().Set("Content-Type", ct)
	}
	if stream.ContentLength != "" {
		w.Header().Set("Content-Length", stream.ContentLength)
	}
	if stream.ContentRange != "" {
		w.Header().Set("Content-Range", stream.ContentRange)
	}
	if stream.AcceptRanges != "" {
		w.Header().Set("Accept-Ranges", stream.AcceptRanges)
	} else {
		w.Header().Set("Accept-Ranges", "bytes")
	}
	if asAttachment {
		w.Header().Set("Content-Disposition", fmt.Sprintf(`attachment; filename=%q`, meta.Name))
	} else {
		w.Header().Set("Content-Disposition", fmt.Sprintf(`inline; filename=%q`, meta.Name))
	}
	w.WriteHeader(stream.StatusCode)
	_, _ = io.Copy(w, stream.Body)
}
