package api

import (
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strconv"
	"strings"
	"sync"

	"lvnpeace/backend/internal/db"
	"lvnpeace/backend/internal/model"
	"lvnpeace/backend/internal/semantic"
	"lvnpeace/backend/internal/storage"
)

func writeVaultLocked(w http.ResponseWriter, reason string) {
	writeJSON(w, http.StatusLocked, map[string]string{
		"error":  "vault_locked",
		"reason": reason,
	})
}

func (s *Server) requireVaultForItem(w http.ResponseWriter, r *http.Request, accountID int64, itemID string) bool {
	if s.auth.Sessions().VerifyVaultUnlock(r) {
		return true
	}
	if itemID == "" || itemID == "root" {
		return true
	}
	if f, err := s.db.GetFileMeta(r.Context(), accountID, itemID); err == nil && f.Trashed {
		writeVaultLocked(w, "trash")
		return false
	}
	if protected, err := s.db.IsPathProtected(r.Context(), accountID, itemID); err == nil && protected {
		writeVaultLocked(w, "protected_folder")
		return false
	}
	return true
}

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
	p := principalFromRequest(r)
	q := r.URL.Query()
	section := q.Get("section")
	parentID := q.Get("parentId")
	vaultUnlocked := p.IsOwner && s.auth.Sessions().VerifyVaultUnlock(r)

	if section == "trash" {
		if !p.IsOwner {
			writeError(w, http.StatusForbidden, "trash is owner-only")
			return
		}
		if !vaultUnlocked {
			writeVaultLocked(w, "trash")
			return
		}
	}

	rootID := acc.RootFolderID
	scopeRootID := ""
	if m, isSandbox := s.isSandboxMember(r); isSandbox {
		rootID = m.HomeFolderID
		scopeRootID = m.HomeFolderID
		if parentID == "" || parentID == "root" {
			parentID = m.HomeFolderID
		}
		if (section == "" || section == "drive") && parentID != m.HomeFolderID {
			if !s.canReadItem(w, r, accountID, parentID) {
				return
			}
		}
	} else if (section == "" || section == "drive") && parentID != "" && parentID != "root" && parentID != acc.RootFolderID && !vaultUnlocked {
		if protected, err := s.db.IsPathProtected(r.Context(), accountID, parentID); err == nil && protected {
			if !p.IsOwner {
				writeError(w, http.StatusForbidden, "folder is restricted")
				return
			}
			writeVaultLocked(w, "protected_folder")
			return
		}
	}

	tagID, _ := strconv.ParseInt(q.Get("tagId"), 10, 64)
	limit, _ := strconv.Atoi(q.Get("limit"))
	offset, _ := strconv.Atoi(q.Get("offset"))

	items, err := s.db.ListFiles(r.Context(), db.ListFilesParams{
		AccountID:        accountID,
		ParentID:         parentID,
		RootID:           rootID,
		ScopeRootID:      scopeRootID,
		Section:          section,
		FileType:         q.Get("type"),
		TagID:            tagID,
		SortBy:           q.Get("sortBy"),
		SortDir:          q.Get("sortDir"),
		Limit:            limit,
		Offset:           offset,
		IncludeProtected: vaultUnlocked,
	})
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	if !p.IsOwner {
		filtered := items[:0]
		for _, it := range items {
			if it.Protected {
				continue
			}
			filtered = append(filtered, it)
		}
		items = filtered
		s.applyMemberCapabilities(r.Context(), p, accountID, items)
	}
	writeJSON(w, http.StatusOK, map[string]any{"files": items})
}

func (s *Server) handleFolderCounts(w http.ResponseWriter, r *http.Request) {
	accountID, err := s.resolveAccountID(r)
	if err != nil || accountID == 0 {
		writeJSON(w, http.StatusOK, map[string]int{"all": 0, "photos": 0, "recent": 0, "starred": 0, "shares": 0, "trash": 0})
		return
	}
	p := principalFromRequest(r)
	if m, isSandbox := s.isSandboxMember(r); isSandbox {
		counts, err := s.db.GetScopedFolderCounts(r.Context(), accountID, m.HomeFolderID)
		if err != nil {
			writeError(w, http.StatusInternalServerError, err.Error())
			return
		}
		writeJSON(w, http.StatusOK, counts)
		return
	}
	counts, err := s.db.GetFolderCounts(r.Context(), accountID)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	if !p.IsOwner {
		counts.Trash = 0
		counts.Shares = 0
	}
	writeJSON(w, http.StatusOK, counts)
}

func (s *Server) handleListFolders(w http.ResponseWriter, r *http.Request) {
	accountID, err := s.resolveAccountID(r)
	if err != nil || accountID == 0 {
		writeJSON(w, http.StatusOK, map[string]any{"folders": []any{}})
		return
	}
	p := principalFromRequest(r)
	vaultUnlocked := p.IsOwner && s.auth.Sessions().VerifyVaultUnlock(r)
	folders, err := s.db.ListFolders(r.Context(), accountID, vaultUnlocked)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	if !p.IsOwner && p.Member != nil {
		allowed, _ := s.writableSubtreeSet(r.Context(), accountID, p.Member)
		filtered := folders[:0]
		for _, fl := range folders {
			if _, ok := allowed[fl.ID]; ok {
				filtered = append(filtered, fl)
			}
		}
		folders = filtered
	}
	writeJSON(w, http.StatusOK, map[string]any{"folders": folders})
}

func (s *Server) handleSearchFiles(w http.ResponseWriter, r *http.Request) {
	accountID, err := s.resolveAccountID(r)
	if err != nil || accountID == 0 {
		writeJSON(w, http.StatusOK, map[string]any{"files": []any{}, "mode": "empty"})
		return
	}
	p := principalFromRequest(r)
	q := r.URL.Query()
	limit, _ := strconv.Atoi(q.Get("limit"))
	vaultUnlocked := p.IsOwner && s.auth.Sessions().VerifyVaultUnlock(r)
	scopeRootID := ""
	if m, isSandbox := s.isSandboxMember(r); isSandbox {
		scopeRootID = m.HomeFolderID
	}

	items, mode, err := s.semantic.Search(r.Context(), semantic.SearchRequest{
		AccountID:        accountID,
		Query:            q.Get("q"),
		FileType:         q.Get("type"),
		Limit:            limit,
		IncludeProtected: vaultUnlocked,
		ScopeRootID:      scopeRootID,
	})
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	if !p.IsOwner && p.Member != nil {
		s.applyMemberCapabilities(r.Context(), p, accountID, items)
	}
	writeJSON(w, http.StatusOK, map[string]any{"files": items, "mode": mode})
}

func (s *Server) handleGetFile(w http.ResponseWriter, r *http.Request) {
	accountID, err := s.resolveAccountID(r)
	if err != nil || accountID == 0 {
		writeError(w, http.StatusBadRequest, "account required")
		return
	}
	fileID := r.PathValue("id")
	if !s.canReadItem(w, r, accountID, fileID) {
		return
	}
	f, err := s.db.GetFile(r.Context(), accountID, fileID)
	if errors.Is(err, db.ErrNotFound) {
		writeError(w, http.StatusNotFound, "file not found")
		return
	}
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	p := principalFromRequest(r)
	if !p.IsOwner {
		slice := []model.FileRecord{*f}
		s.applyMemberCapabilities(r.Context(), p, accountID, slice)
		*f = slice[0]
	}
	writeJSON(w, http.StatusOK, f)
}

func (s *Server) handleSetFolderProtected(w http.ResponseWriter, r *http.Request) {
	accountID, err := s.resolveAccountID(r)
	if err != nil || accountID == 0 {
		writeError(w, http.StatusBadRequest, "account required")
		return
	}
	folderID := r.PathValue("id")
	f, err := s.db.GetFile(r.Context(), accountID, folderID)
	if errors.Is(err, db.ErrNotFound) {
		writeError(w, http.StatusNotFound, "folder not found")
		return
	}
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	if !f.IsFolder {
		writeError(w, http.StatusBadRequest, "only folders can be protected")
		return
	}

	var body struct {
		Protected bool `json:"protected"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeError(w, http.StatusBadRequest, "invalid payload")
		return
	}

	if !body.Protected || f.Protected {
		if !s.auth.Sessions().VerifyVaultUnlock(r) {
			writeVaultLocked(w, "protected_folder")
			return
		}
	}

	if err := s.db.SetFolderProtected(r.Context(), accountID, folderID, body.Protected); err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	updated, err := s.db.GetFile(r.Context(), accountID, folderID)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, updated)
}

func (s *Server) handleBreadcrumbs(w http.ResponseWriter, r *http.Request) {
	accountID, err := s.resolveAccountID(r)
	if err != nil || accountID == 0 {
		writeJSON(w, http.StatusOK, map[string]any{"breadcrumbs": []any{}})
		return
	}
	if m, isSandbox := s.isSandboxMember(r); isSandbox {
		targetID := r.PathValue("id")
		if targetID == "" || targetID == "root" {
			targetID = m.HomeFolderID
		}
		rootLabel := m.HomeFolderName
		if rootLabel == "" {
			rootLabel = m.DisplayName
		}
		crumbs, err := s.db.GetScopedBreadcrumbs(r.Context(), accountID, m.HomeFolderID, rootLabel, targetID)
		if err != nil {
			writeError(w, http.StatusInternalServerError, err.Error())
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"breadcrumbs": crumbs})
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
	resolvedParent, ok := s.canWriteFolder(w, r, accountID, body.ParentID)
	if !ok {
		return
	}
	rec, err := s.provider.CreateFolder(r.Context(), accountID, resolvedParent, body.Name)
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
	fileID := r.PathValue("id")
	var patch storage.UpdatePatch
	if err := json.NewDecoder(r.Body).Decode(&patch); err != nil {
		writeError(w, http.StatusBadRequest, "invalid patch payload")
		return
	}
	p := principalFromRequest(r)
	if !p.IsOwner && patch.Trashed != nil && !*patch.Trashed {
		writeError(w, http.StatusForbidden, "restoring from trash is owner-only")
		return
	}
	isTrashOp := patch.Trashed != nil && *patch.Trashed
	if !s.canMutateItem(w, r, accountID, fileID, isTrashOp) {
		return
	}
	if patch.ParentID != nil {
		resolvedParent, ok := s.canWriteFolder(w, r, accountID, *patch.ParentID)
		if !ok {
			return
		}
		patch.ParentID = &resolvedParent
	}
	rec, err := s.provider.UpdateFile(r.Context(), accountID, fileID, patch)
	if err != nil {
		writeError(w, http.StatusBadGateway, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, rec)
}

func (s *Server) handleCopyFiles(w http.ResponseWriter, r *http.Request) {
	accountID, err := s.resolveAccountID(r)
	if err != nil || accountID == 0 {
		writeError(w, http.StatusBadRequest, "account required")
		return
	}
	var body struct {
		FileIDs             []string `json:"fileIds"`
		DestinationParentID string   `json:"destinationParentId"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil || len(body.FileIDs) == 0 {
		writeError(w, http.StatusBadRequest, "fileIds is required")
		return
	}
	resolvedDest, ok := s.canWriteFolder(w, r, accountID, body.DestinationParentID)
	if !ok {
		return
	}
	body.DestinationParentID = resolvedDest
	for _, id := range body.FileIDs {
		if !s.canReadItem(w, r, accountID, id) {
			return
		}
	}

	copied := 0
	failed := 0
	var lastErr string
	for _, id := range body.FileIDs {
		if _, err := s.provider.CopyFile(r.Context(), accountID, id, body.DestinationParentID); err != nil {
			failed++
			lastErr = err.Error()
			continue
		}
		copied++
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"copied":    copied,
		"failed":    failed,
		"lastError": lastErr,
	})
}

func (s *Server) handleDeleteFile(w http.ResponseWriter, r *http.Request) {
	accountID, err := s.resolveAccountID(r)
	if err != nil || accountID == 0 {
		writeError(w, http.StatusBadRequest, "account required")
		return
	}
	fileID := r.PathValue("id")
	if !s.requireVaultForItem(w, r, accountID, fileID) {
		return
	}
	targetName := fileID
	if meta, err := s.db.GetFileMeta(r.Context(), accountID, fileID); err == nil && meta.Name != "" {
		targetName = meta.Name
	}
	if err := s.provider.DeleteFile(r.Context(), accountID, fileID); err != nil {
		writeError(w, http.StatusBadGateway, err.Error())
		return
	}
	s.logSecurityEvent(r, "Owner", "delete_permanent", targetName)
	writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
}

func (s *Server) handleBatchDeleteFiles(w http.ResponseWriter, r *http.Request) {
	accountID, err := s.resolveAccountID(r)
	if err != nil || accountID == 0 {
		writeError(w, http.StatusBadRequest, "account required")
		return
	}
	var body struct {
		FileIDs []string `json:"fileIds"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil || len(body.FileIDs) == 0 {
		writeError(w, http.StatusBadRequest, "fileIds is required")
		return
	}
	for _, id := range body.FileIDs {
		if !s.requireVaultForItem(w, r, accountID, id) {
			return
		}
	}

	var (
		mu      sync.Mutex
		wg      sync.WaitGroup
		sem     = make(chan struct{}, 8)
		deleted int
		failed  int
		lastErr string
	)
	for _, id := range body.FileIDs {
		wg.Add(1)
		sem <- struct{}{}
		go func(fileID string) {
			defer wg.Done()
			defer func() { <-sem }()
			if err := s.provider.DeleteFile(r.Context(), accountID, fileID); err != nil {
				mu.Lock()
				failed++
				lastErr = err.Error()
				mu.Unlock()
				return
			}
			mu.Lock()
			deleted++
			mu.Unlock()
		}(id)
	}
	wg.Wait()

	if deleted > 0 {
		s.logSecurityEvent(r, "Owner", "delete_permanent", fmt.Sprintf("%d items deleted permanently", deleted))
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"deleted":   deleted,
		"failed":    failed,
		"lastError": lastErr,
	})
}

func (s *Server) handleBatchTrashFiles(w http.ResponseWriter, r *http.Request) {
	accountID, err := s.resolveAccountID(r)
	if err != nil || accountID == 0 {
		writeError(w, http.StatusBadRequest, "account required")
		return
	}
	var body struct {
		FileIDs []string `json:"fileIds"`
		Trashed bool     `json:"trashed"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil || len(body.FileIDs) == 0 {
		writeError(w, http.StatusBadRequest, "fileIds is required")
		return
	}
	p := principalFromRequest(r)
	if !p.IsOwner && !body.Trashed {
		writeError(w, http.StatusForbidden, "restoring from trash is owner-only")
		return
	}
	for _, id := range body.FileIDs {
		if !s.canMutateItem(w, r, accountID, id, body.Trashed) {
			return
		}
	}

	trashedVal := body.Trashed
	patch := storage.UpdatePatch{Trashed: &trashedVal}

	var (
		mu      sync.Mutex
		wg      sync.WaitGroup
		sem     = make(chan struct{}, 8)
		updated int
		failed  int
		lastErr string
	)
	for _, id := range body.FileIDs {
		wg.Add(1)
		sem <- struct{}{}
		go func(fileID string) {
			defer wg.Done()
			defer func() { <-sem }()
			if _, err := s.provider.UpdateFile(r.Context(), accountID, fileID, patch); err != nil {
				mu.Lock()
				failed++
				lastErr = err.Error()
				mu.Unlock()
				return
			}
			mu.Lock()
			updated++
			mu.Unlock()
		}(id)
	}
	wg.Wait()

	writeJSON(w, http.StatusOK, map[string]any{
		"updated":   updated,
		"failed":    failed,
		"lastError": lastErr,
	})
}

func (s *Server) handleBatchRenameFiles(w http.ResponseWriter, r *http.Request) {
	accountID, err := s.resolveAccountID(r)
	if err != nil || accountID == 0 {
		writeError(w, http.StatusBadRequest, "account required")
		return
	}
	var body struct {
		Items []struct {
			ID   string `json:"id"`
			Name string `json:"name"`
		} `json:"items"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil || len(body.Items) == 0 {
		writeError(w, http.StatusBadRequest, "items required")
		return
	}
	if len(body.Items) > 500 {
		writeError(w, http.StatusBadRequest, "maximum 500 items per batch")
		return
	}

	type renameJob struct {
		id   string
		name string
	}
	jobsList := make([]renameJob, 0, len(body.Items))
	for _, it := range body.Items {
		id := strings.TrimSpace(it.ID)
		name := strings.TrimSpace(it.Name)
		if id == "" || name == "" {
			continue
		}
		if !s.canMutateItem(w, r, accountID, id, false) {
			return
		}
		jobsList = append(jobsList, renameJob{id: id, name: name})
	}

	var (
		mu      sync.Mutex
		wg      sync.WaitGroup
		sem     = make(chan struct{}, 8)
		renamed int
		failed  int
		lastErr string
	)
	for _, job := range jobsList {
		wg.Add(1)
		sem <- struct{}{}
		go func(j renameJob) {
			defer wg.Done()
			defer func() { <-sem }()
			n := j.name
			if _, err := s.provider.UpdateFile(r.Context(), accountID, j.id, storage.UpdatePatch{Name: &n}); err != nil {
				mu.Lock()
				failed++
				lastErr = err.Error()
				mu.Unlock()
				return
			}
			mu.Lock()
			renamed++
			mu.Unlock()
		}(job)
	}
	wg.Wait()

	writeJSON(w, http.StatusOK, map[string]any{
		"renamed":   renamed,
		"failed":    failed,
		"lastError": lastErr,
	})
}

func (s *Server) handleUpdateFileOCR(w http.ResponseWriter, r *http.Request) {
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
		Text string `json:"text"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeError(w, http.StatusBadRequest, "invalid payload")
		return
	}
	if err := s.db.UpdateFileOCRText(r.Context(), accountID, fileID, body.Text); err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
}

func (s *Server) handleEmptyTrash(w http.ResponseWriter, r *http.Request) {
	accountID, err := s.resolveAccountID(r)
	if err != nil || accountID == 0 {
		writeError(w, http.StatusBadRequest, "account required")
		return
	}
	if !s.auth.Sessions().VerifyVaultUnlock(r) {
		writeVaultLocked(w, "trash")
		return
	}
	if err := s.provider.EmptyTrash(r.Context(), accountID); err != nil {
		writeError(w, http.StatusBadGateway, err.Error())
		return
	}
	s.logSecurityEvent(r, "Owner", "empty_trash", "Emptied Trash")
	writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
}

func (s *Server) handleThumbnail(w http.ResponseWriter, r *http.Request) {
	accountID, err := s.resolveAccountID(r)
	if err != nil || accountID == 0 {
		http.NotFound(w, r)
		return
	}
	fileID := r.PathValue("id")
	if !s.canReadItem(w, r, accountID, fileID) {
		return
	}
	path, ct, err := s.provider.FetchThumbnail(r.Context(), accountID, fileID, r.URL.Query().Get("size"))
	if err != nil {
		http.NotFound(w, r)
		return
	}
	w.Header().Set("Content-Type", ct)
	w.Header().Set("Cache-Control", "private, max-age=31536000, immutable")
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
	if !s.canReadItem(w, r, accountID, fileID) {
		return
	}
	s.streamFileDirect(w, r, accountID, fileID, asAttachment)
}

func (s *Server) streamFileDirect(w http.ResponseWriter, r *http.Request, accountID int64, fileID string, asAttachment bool) {
	meta, err := s.db.GetFile(r.Context(), accountID, fileID)
	if err != nil {
		writeError(w, http.StatusNotFound, "file not found")
		return
	}
	if meta.IsFolder {
		if !asAttachment {
			writeError(w, http.StatusBadRequest, "cannot stream a folder")
			return
		}
		s.streamFolderZip(w, r, accountID, meta.ID, meta.Name, s.auth.Sessions().VerifyVaultUnlock(r))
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

	if !asAttachment && isUnsafeInlineMime(ct) {
		w.Header().Set("Content-Security-Policy", "sandbox")
		ct = "text/plain; charset=utf-8"
	} else if !strings.EqualFold(ct, "application/pdf") {
		w.Header().Set("Content-Security-Policy", "sandbox")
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
	filename := meta.Name
	if strings.HasPrefix(meta.MimeType, "application/vnd.google-apps.") &&
		strings.EqualFold(ct, "application/pdf") &&
		!strings.HasSuffix(strings.ToLower(filename), ".pdf") {
		filename += ".pdf"
	}
	if asAttachment {
		w.Header().Set("Content-Disposition", fmt.Sprintf(`attachment; filename=%q`, filename))
	} else {
		w.Header().Set("Content-Disposition", fmt.Sprintf(`inline; filename=%q`, filename))
	}
	w.WriteHeader(stream.StatusCode)
	_, _ = io.Copy(w, stream.Body)
}
