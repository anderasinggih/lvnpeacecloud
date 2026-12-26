package api

import (
	"encoding/json"
	"net/http"
	"strings"
	"sync"
	"sync/atomic"

	"lvnpeace/backend/internal/storage"
)

func (s *Server) handleAnalytics(w http.ResponseWriter, r *http.Request) {
	accountID, err := s.resolveAccountID(r)
	if err != nil || accountID == 0 {
		writeError(w, http.StatusBadRequest, "account required")
		return
	}
	vaultUnlocked := s.auth.Sessions().VerifyVaultUnlock(r)
	report, err := s.db.GetAnalytics(r.Context(), accountID, vaultUnlocked)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, report)
}

func (s *Server) handleTrashDuplicates(w http.ResponseWriter, r *http.Request) {
	accountID, err := s.resolveAccountID(r)
	if err != nil || accountID == 0 {
		writeError(w, http.StatusBadRequest, "account required")
		return
	}

	var body struct {
		FileIDs []string `json:"fileIds"`
	}
	_ = json.NewDecoder(r.Body).Decode(&body)

	vaultUnlocked := s.auth.Sessions().VerifyVaultUnlock(r)

	type target struct {
		id   string
		size int64
	}
	targets := make([]target, 0)
	if len(body.FileIDs) > 0 {
		seen := make(map[string]struct{}, len(body.FileIDs))
		for _, raw := range body.FileIDs {
			id := strings.TrimSpace(raw)
			if id == "" {
				continue
			}
			if _, ok := seen[id]; ok {
				continue
			}
			seen[id] = struct{}{}
			if !vaultUnlocked {
				if prot, err := s.db.IsPathProtected(r.Context(), accountID, id); err == nil && prot {
					continue
				}
			}
			if meta, err := s.db.GetFileMeta(r.Context(), accountID, id); err == nil && !meta.Trashed && meta.CanTrash {
				targets = append(targets, target{id: meta.ID, size: meta.Size})
			}
		}
	} else {
		extras, err := s.db.ListDuplicateExtraFiles(r.Context(), accountID, vaultUnlocked)
		if err != nil {
			writeError(w, http.StatusInternalServerError, err.Error())
			return
		}
		for _, f := range extras {
			targets = append(targets, target{id: f.ID, size: f.Size})
		}
	}

	if len(targets) == 0 {
		writeJSON(w, http.StatusOK, map[string]any{"trashed": 0, "failed": 0, "reclaimedBytes": 0})
		return
	}

	trashedVal := true
	patch := storage.UpdatePatch{Trashed: &trashedVal}

	workers := 8
	if len(targets) < workers {
		workers = len(targets)
	}
	jobs := make(chan target, len(targets))
	for _, t := range targets {
		jobs <- t
	}
	close(jobs)

	var trashed, failed, reclaimed atomic.Int64
	var wg sync.WaitGroup
	for i := 0; i < workers; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for item := range jobs {
				if _, err := s.provider.UpdateFile(r.Context(), accountID, item.id, patch); err != nil {
					failed.Add(1)
					continue
				}
				trashed.Add(1)
				reclaimed.Add(item.size)
			}
		}()
	}
	wg.Wait()

	writeJSON(w, http.StatusOK, map[string]any{
		"trashed":        trashed.Load(),
		"failed":         failed.Load(),
		"reclaimedBytes": reclaimed.Load(),
	})
}

func (s *Server) handleTrashOldScreenshots(w http.ResponseWriter, r *http.Request) {
	accountID, err := s.resolveAccountID(r)
	if err != nil || accountID == 0 {
		writeError(w, http.StatusBadRequest, "account required")
		return
	}
	vaultUnlocked := s.auth.Sessions().VerifyVaultUnlock(r)
	items, err := s.db.ListOldScreenshots(r.Context(), accountID, vaultUnlocked, 500)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	if len(items) == 0 {
		writeJSON(w, http.StatusOK, map[string]any{"trashed": 0, "failed": 0, "reclaimedBytes": 0})
		return
	}

	trashedVal := true
	patch := storage.UpdatePatch{Trashed: &trashedVal}

	workers := 8
	if len(items) < workers {
		workers = len(items)
	}
	type shotTarget struct {
		id   string
		size int64
	}
	jobs := make(chan shotTarget, len(items))
	for _, f := range items {
		jobs <- shotTarget{id: f.ID, size: f.Size}
	}
	close(jobs)

	var trashed, failed, reclaimed atomic.Int64
	var wg sync.WaitGroup
	for i := 0; i < workers; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for item := range jobs {
				if _, err := s.provider.UpdateFile(r.Context(), accountID, item.id, patch); err != nil {
					failed.Add(1)
					continue
				}
				trashed.Add(1)
				reclaimed.Add(item.size)
			}
		}()
	}
	wg.Wait()

	writeJSON(w, http.StatusOK, map[string]any{
		"trashed":        trashed.Load(),
		"failed":         failed.Load(),
		"reclaimedBytes": reclaimed.Load(),
	})
}

func (s *Server) handleDismissBurst(w http.ResponseWriter, r *http.Request) {
	accountID, err := s.resolveAccountID(r)
	if err != nil || accountID == 0 {
		writeError(w, http.StatusBadRequest, "account required")
		return
	}
	var body struct {
		BurstKey string `json:"burstKey"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeError(w, http.StatusBadRequest, "invalid request body")
		return
	}
	key := strings.TrimSpace(body.BurstKey)
	if key == "" {
		writeError(w, http.StatusBadRequest, "burstKey required")
		return
	}
	if err := s.db.DismissBurstGroup(r.Context(), accountID, key); err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
}
