package api

import (
	"encoding/json"
	"errors"
	"net/http"
	"regexp"
	"strconv"
	"strings"
	"time"

	"lvnpeace/backend/internal/crypto"
	"lvnpeace/backend/internal/db"
)

var validSlugRe = regexp.MustCompile(`^[a-z0-9][a-z0-9-_]{1,62}$`)

func (s *Server) handleListShares(w http.ResponseWriter, r *http.Request) {
	accountID, err := s.resolveAccountID(r)
	if err != nil || accountID == 0 {
		writeJSON(w, http.StatusOK, map[string]any{"shares": []any{}})
		return
	}
	list, err := s.db.ListShares(r.Context(), accountID, r.URL.Query().Get("fileId"))
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"shares": list})
}

func (s *Server) handleCreateShare(w http.ResponseWriter, r *http.Request) {
	accountID, err := s.resolveAccountID(r)
	if err != nil || accountID == 0 {
		writeError(w, http.StatusBadRequest, "account required")
		return
	}
	var body struct {
		FileID       string `json:"fileId"`
		Slug         string `json:"slug"`
		Pin          string `json:"pin"`
		ExpiresHours int    `json:"expiresHours"` // 0 = never
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil || strings.TrimSpace(body.FileID) == "" {
		writeError(w, http.StatusBadRequest, "fileId is required")
		return
	}
	if !s.requireVaultForItem(w, r, accountID, body.FileID) {
		return
	}

	slug := strings.ToLower(strings.TrimSpace(body.Slug))
	if slug == "" {
		slug, err = crypto.GenerateSlug(8)
		if err != nil {
			writeError(w, http.StatusInternalServerError, err.Error())
			return
		}
	}
	if !validSlugRe.MatchString(slug) {
		writeError(w, http.StatusBadRequest, "slug must be 2-63 lowercase letters, numbers, '-' or '_'")
		return
	}

	var hash string
	if pin := strings.TrimSpace(body.Pin); pin != "" {
		hash, err = crypto.HashArgon2id(pin)
		if err != nil {
			writeError(w, http.StatusInternalServerError, err.Error())
			return
		}
	}

	var exp *time.Time
	if body.ExpiresHours > 0 {
		t := time.Now().UTC().Add(time.Duration(body.ExpiresHours) * time.Hour)
		exp = &t
	}

	link, err := s.db.CreateShareLink(r.Context(), accountID, slug, body.FileID, hash, exp)
	if err != nil {
		writeError(w, http.StatusConflict, "slug already exists or failed to create share link")
		return
	}
	writeJSON(w, http.StatusCreated, link)
}

func (s *Server) handleDeleteShare(w http.ResponseWriter, r *http.Request) {
	accountID, err := s.resolveAccountID(r)
	if err != nil || accountID == 0 {
		writeError(w, http.StatusBadRequest, "account required")
		return
	}
	id, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
	if err != nil {
		writeError(w, http.StatusBadRequest, "invalid share id")
		return
	}
	if err := s.db.DeleteShareLink(r.Context(), accountID, id); err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
}

func (s *Server) handlePublicShareMeta(w http.ResponseWriter, r *http.Request) {
	slug := r.PathValue("slug")
	link, err := s.db.GetShareBySlug(r.Context(), slug)
	if errors.Is(err, db.ErrNotFound) {
		writeError(w, http.StatusNotFound, "share link not found")
		return
	}
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	if link.ExpiresAt != nil && time.Now().UTC().After(*link.ExpiresAt) {
		writeError(w, http.StatusGone, "share link has expired")
		return
	}

	unlocked := !link.HasPassword || s.auth.Sessions().VerifyShareUnlock(r, slug)
	writeJSON(w, http.StatusOK, map[string]any{
		"slug":             link.Slug,
		"fileName":         link.FileName,
		"fileMimeType":     link.FileMimeType,
		"fileSize":         link.FileSize,
		"requiresPassword": link.HasPassword && !unlocked,
		"unlocked":         unlocked,
		"expiresAt":        link.ExpiresAt,
		"downloadCount":    link.DownloadCount,
	})
}

func (s *Server) handlePublicShareUnlock(w http.ResponseWriter, r *http.Request) {
	slug := r.PathValue("slug")
	link, err := s.db.GetShareBySlug(r.Context(), slug)
	if errors.Is(err, db.ErrNotFound) {
		writeError(w, http.StatusNotFound, "share link not found")
		return
	}
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	if link.ExpiresAt != nil && time.Now().UTC().After(*link.ExpiresAt) {
		writeError(w, http.StatusGone, "share link has expired")
		return
	}

	var body struct {
		Pin string `json:"pin"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeError(w, http.StatusBadRequest, "invalid request body")
		return
	}
	if link.HasPassword && !crypto.VerifyArgon2id(link.PasswordHash, strings.TrimSpace(body.Pin)) {
		writeError(w, http.StatusUnauthorized, "invalid PIN")
		return
	}
	if err := s.auth.Sessions().SetShareUnlock(w, slug); err != nil {
		writeError(w, http.StatusInternalServerError, "failed to unlock share")
		return
	}
	writeJSON(w, http.StatusOK, map[string]bool{"unlocked": true})
}

func (s *Server) handlePublicShareDownload(w http.ResponseWriter, r *http.Request) {
	s.servePublicShare(w, r, true)
}

func (s *Server) handlePublicShareStream(w http.ResponseWriter, r *http.Request) {
	s.servePublicShare(w, r, false)
}

func (s *Server) servePublicShare(w http.ResponseWriter, r *http.Request, asAttachment bool) {
	slug := r.PathValue("slug")
	link, err := s.db.GetShareBySlug(r.Context(), slug)
	if errors.Is(err, db.ErrNotFound) {
		writeError(w, http.StatusNotFound, "share link not found")
		return
	}
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	if link.ExpiresAt != nil && time.Now().UTC().After(*link.ExpiresAt) {
		writeError(w, http.StatusGone, "share link has expired")
		return
	}
	if link.HasPassword && !s.auth.Sessions().VerifyShareUnlock(r, slug) {
		writeError(w, http.StatusUnauthorized, "PIN required")
		return
	}
	// Refuse to serve trashed or protected files over public share links
	if f, err := s.db.GetFile(r.Context(), link.AccountID, link.FileID); err != nil || f.Trashed {
		writeError(w, http.StatusNotFound, "shared file unavailable")
		return
	}
	if protected, err := s.db.IsPathProtected(r.Context(), link.AccountID, link.FileID); err == nil && protected {
		writeError(w, http.StatusForbidden, "shared file is protected")
		return
	}
	if asAttachment {
		_ = s.db.IncrementShareDownload(r.Context(), link.ID)
	}
	s.streamFileDirect(w, r, link.AccountID, link.FileID, asAttachment)
}
