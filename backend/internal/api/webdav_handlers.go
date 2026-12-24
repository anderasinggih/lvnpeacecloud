package api

import (
	"crypto/rand"
	"encoding/base32"
	"errors"
	"net/http"
	"strings"

	"lvnpeace/backend/internal/crypto"
	"lvnpeace/backend/internal/db"
)

func generateWebDAVPassword() (string, error) {
	raw := make([]byte, 10)
	if _, err := rand.Read(raw); err != nil {
		return "", err
	}
	code := strings.ToLower(strings.TrimRight(base32.StdEncoding.EncodeToString(raw), "="))
	// Format as lvn-xxxx-xxxx-xxxx-xxxx (16 chars = 80 bits of entropy, easy to type/copy)
	if len(code) < 16 {
		return "lvn-" + code, nil
	}
	return "lvn-" + code[0:4] + "-" + code[4:8] + "-" + code[8:12] + "-" + code[12:16], nil
}

func (s *Server) webdavMountURL(r *http.Request) string {
	base := strings.TrimRight(s.cfg.BaseURL, "/")
	if base == "" {
		scheme := "http"
		if r.TLS != nil || strings.EqualFold(r.Header.Get("X-Forwarded-Proto"), "https") {
			scheme = "https"
		}
		base = scheme + "://" + r.Host
	}
	return base + "/webdav"
}

func (s *Server) handleGetWebDAV(w http.ResponseWriter, r *http.Request) {
	accountID, err := s.resolveAccountID(r)
	if err != nil || accountID == 0 {
		writeError(w, http.StatusBadRequest, "account required")
		return
	}
	acc, err := s.db.GetAccount(r.Context(), accountID)
	if err != nil {
		writeError(w, http.StatusNotFound, "account not found")
		return
	}

	cred, err := s.db.GetWebDAVCredentialByAccount(r.Context(), accountID)
	if errors.Is(err, db.ErrNotFound) {
		writeJSON(w, http.StatusOK, map[string]any{
			"enabled":  false,
			"url":      s.webdavMountURL(r),
			"username": acc.Email,
		})
		return
	}
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"enabled":    true,
		"url":        s.webdavMountURL(r),
		"username":   cred.Username,
		"createdAt":  cred.CreatedAt,
		"lastUsedAt": cred.LastUsedAt,
	})
}

func (s *Server) handleGenerateWebDAV(w http.ResponseWriter, r *http.Request) {
	accountID, err := s.resolveAccountID(r)
	if err != nil || accountID == 0 {
		writeError(w, http.StatusBadRequest, "account required")
		return
	}
	acc, err := s.db.GetAccount(r.Context(), accountID)
	if err != nil {
		writeError(w, http.StatusNotFound, "account not found")
		return
	}

	plain, err := generateWebDAVPassword()
	if err != nil {
		writeError(w, http.StatusInternalServerError, "failed to generate password")
		return
	}
	hash, err := crypto.HashArgon2id(plain)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "failed to hash password")
		return
	}
	if err := s.db.UpsertWebDAVCredential(r.Context(), accountID, acc.Email, hash); err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	if s.webdav != nil {
		s.webdav.InvalidateAuthCache()
	}

	writeJSON(w, http.StatusOK, map[string]any{
		"enabled":  true,
		"url":      s.webdavMountURL(r),
		"username": strings.ToLower(strings.TrimSpace(acc.Email)),
		"password": plain,
	})
}

func (s *Server) handleDeleteWebDAV(w http.ResponseWriter, r *http.Request) {
	accountID, err := s.resolveAccountID(r)
	if err != nil || accountID == 0 {
		writeError(w, http.StatusBadRequest, "account required")
		return
	}
	if err := s.db.DeleteWebDAVCredential(r.Context(), accountID); err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	if s.webdav != nil {
		s.webdav.InvalidateAuthCache()
	}
	writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
}
