package api

import (
	"encoding/json"
	"errors"
	"log"
	"net/http"
	"strings"

	"lvnpeace/backend/internal/db"
	"lvnpeace/backend/internal/model"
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
	resolvedParent, ok := s.canWriteFolder(w, r, accountID, req.ParentID)
	if !ok {
		return
	}
	req.ParentID = resolvedParent
	origin := strings.TrimSpace(r.Header.Get("Origin"))
	if origin == "" {
		origin = strings.TrimRight(s.cfg.FrontendURL, "/")
	}
	if origin == "" {
		origin = strings.TrimRight(s.cfg.BaseURL, "/")
	}
	req.Origin = origin

	uploadID, err := s.provider.InitUpload(r.Context(), accountID, req)
	if err != nil {
		log.Printf("[upload] init error (%s): %v", req.Name, err)
		writeError(w, http.StatusBadGateway, err.Error())
		return
	}
	resp := map[string]string{"uploadId": uploadID}
	if sess, err := s.db.GetUploadSession(r.Context(), uploadID); err == nil && sess.UploadURL != "" {
		resp["uploadUrl"] = sess.UploadURL
	}
	writeJSON(w, http.StatusCreated, resp)
}

func (s *Server) verifyUploadSessionAccess(w http.ResponseWriter, r *http.Request, uploadID string) bool {
	p := principalFromRequest(r)
	if p.IsOwner {
		return true
	}
	sess, err := s.db.GetUploadSession(r.Context(), uploadID)
	if errors.Is(err, db.ErrNotFound) {
		return true
	}
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return false
	}
	if p.Member == nil || sess.AccountID != p.Member.AccountID {
		writeError(w, http.StatusForbidden, "access denied")
		return false
	}
	_, ok := s.canWriteFolder(w, r, sess.AccountID, sess.ParentID)
	return ok
}

func (s *Server) handleUploadStatus(w http.ResponseWriter, r *http.Request) {
	uploadID := r.PathValue("uploadId")
	if !s.verifyUploadSessionAccess(w, r, uploadID) {
		return
	}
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
	if !s.verifyUploadSessionAccess(w, r, uploadID) {
		return
	}
	res, err := s.provider.UploadChunk(r.Context(), uploadID, r.Header.Get("Content-Range"), r.Body, r.ContentLength)
	if err != nil {
		log.Printf("[upload] chunk error (%s): %v", uploadID, err)
		writeError(w, http.StatusBadGateway, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, res)
}

func (s *Server) handleUploadComplete(w http.ResponseWriter, r *http.Request) {
	uploadID := r.PathValue("uploadId")
	if !s.verifyUploadSessionAccess(w, r, uploadID) {
		return
	}
	var body struct {
		FileID   string          `json:"fileId"`
		FileMeta json.RawMessage `json:"fileMeta"`
	}
	_ = json.NewDecoder(r.Body).Decode(&body)

	rec, err := s.provider.FinalizeUpload(r.Context(), uploadID, body.FileID, body.FileMeta)
	if err != nil {
		log.Printf("[upload] finalize error (%s): %v", uploadID, err)
		writeError(w, http.StatusBadGateway, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"completed": true, "file": rec})
}

func (s *Server) handleUploadCancel(w http.ResponseWriter, r *http.Request) {
	uploadID := r.PathValue("uploadId")
	if !s.verifyUploadSessionAccess(w, r, uploadID) {
		return
	}
	s.provider.CancelUpload(uploadID)
	writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
}

func (s *Server) handleEnsureFolder(w http.ResponseWriter, r *http.Request) {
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
	resolvedParent, ok := s.canWriteFolder(w, r, accountID, body.ParentID)
	if !ok {
		return
	}
	body.ParentID = resolvedParent

	acc, err := s.db.GetAccount(r.Context(), accountID)
	if err != nil {
		writeError(w, http.StatusNotFound, "account not found")
		return
	}
	parentID := strings.TrimSpace(body.ParentID)
	if parentID == "" || parentID == "root" {
		parentID = acc.RootFolderID
	}

	existing, err := s.db.FindChildFolder(r.Context(), accountID, parentID, body.Name)
	if err == nil && existing != nil {
		writeJSON(w, http.StatusOK, existing)
		return
	}
	if err != nil && !errors.Is(err, db.ErrNotFound) {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}

	rec, err := s.provider.CreateFolder(r.Context(), accountID, parentID, body.Name)
	if err != nil {
		writeError(w, http.StatusBadGateway, err.Error())
		return
	}
	writeJSON(w, http.StatusCreated, rec)
}

func (s *Server) handleCheckUploadConflicts(w http.ResponseWriter, r *http.Request) {
	accountID, err := s.resolveAccountID(r)
	if err != nil || accountID == 0 {
		writeError(w, http.StatusBadRequest, "account required")
		return
	}
	var req struct {
		ParentID string `json:"parentId"`
		Items    []struct {
			RelativeDir string `json:"relativeDir"`
			Name        string `json:"name"`
			Size        int64  `json:"size"`
		} `json:"items"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid payload")
		return
	}
	resolvedParent, ok := s.canWriteFolder(w, r, accountID, req.ParentID)
	if !ok {
		return
	}
	req.ParentID = resolvedParent

	acc, err := s.db.GetAccount(r.Context(), accountID)
	if err != nil {
		writeError(w, http.StatusNotFound, "account not found")
		return
	}
	baseParent := strings.TrimSpace(req.ParentID)
	if baseParent == "" || baseParent == "root" {
		baseParent = acc.RootFolderID
	}

	type conflictItem struct {
		Index          int    `json:"index"`
		RelativeDir    string `json:"relativeDir"`
		Name           string `json:"name"`
		ExistingFileID string `json:"existingFileId"`
		ExistingSize   int64  `json:"existingSize"`
		SameSize       bool   `json:"sameSize"`
	}

	childrenCache := make(map[string][]model.FileRecord)
	folderMapCache := make(map[string]map[string]string)
	fileMapCache := make(map[string]map[string]model.FileRecord)
	loadChildren := func(folderID string) {
		if _, ok := childrenCache[folderID]; ok {
			return
		}
		list, err := s.db.ListDirectChildrenFast(r.Context(), accountID, folderID)
		if err != nil {
			list = nil
		}
		childrenCache[folderID] = list
		fMap := make(map[string]string)
		fileMap := make(map[string]model.FileRecord, len(list))
		for _, child := range list {
			if child.IsFolder {
				if _, exists := fMap[child.Name]; !exists {
					fMap[child.Name] = child.ID
				}
			} else {
				if _, exists := fileMap[child.Name]; !exists {
					fileMap[child.Name] = child
				}
			}
		}
		folderMapCache[folderID] = fMap
		fileMapCache[folderID] = fileMap
	}

	dirIDCache := map[string]string{"": baseParent}
	resolveDir := func(relDir string) string {
		relDir = strings.Trim(strings.TrimSpace(relDir), "/")
		if id, ok := dirIDCache[relDir]; ok {
			return id
		}
		curr := baseParent
		parts := strings.Split(relDir, "/")
		built := ""
		for _, seg := range parts {
			if seg == "" {
				continue
			}
			if built == "" {
				built = seg
			} else {
				built += "/" + seg
			}
			if cached, ok := dirIDCache[built]; ok {
				curr = cached
				if curr == "" {
					return ""
				}
				continue
			}
			loadChildren(curr)
			foundID := folderMapCache[curr][seg]
			dirIDCache[built] = foundID
			curr = foundID
			if curr == "" {
				return ""
			}
		}
		return curr
	}

	conflicts := make([]conflictItem, 0)
	for idx, it := range req.Items {
		targetFolderID := resolveDir(it.RelativeDir)
		if targetFolderID == "" {
			continue
		}
		loadChildren(targetFolderID)
		if child, ok := fileMapCache[targetFolderID][it.Name]; ok {
			conflicts = append(conflicts, conflictItem{
				Index:          idx,
				RelativeDir:    it.RelativeDir,
				Name:           it.Name,
				ExistingFileID: child.ID,
				ExistingSize:   child.Size,
				SameSize:       child.Size == it.Size,
			})
		}
	}

	writeJSON(w, http.StatusOK, map[string]any{"conflicts": conflicts})
}
