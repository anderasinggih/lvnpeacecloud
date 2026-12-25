package api

import (
	"encoding/json"
	"errors"
	"net/http"
	"strconv"
	"strings"

	"lvnpeace/backend/internal/crypto"
	"lvnpeace/backend/internal/db"
	"lvnpeace/backend/internal/model"
)

func (s *Server) handleListMembers(w http.ResponseWriter, r *http.Request) {
	list, err := s.db.ListMembers(r.Context())
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"members": list})
}

func (s *Server) handleCreateMember(w http.ResponseWriter, r *http.Request) {
	accountID, err := s.resolveAccountID(r)
	if err != nil || accountID == 0 {
		writeError(w, http.StatusBadRequest, "connect a Google Drive account first")
		return
	}

	var body struct {
		DisplayName   string `json:"displayName"`
		HomeFolderID  string `json:"homeFolderId"`
		NewFolderName string `json:"newFolderName"`
		AccessMode    string `json:"accessMode"`
		CanTrashOwn   *bool  `json:"canTrashOwn"`
		Passphrase    string `json:"passphrase"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeError(w, http.StatusBadRequest, "invalid payload")
		return
	}

	name := strings.TrimSpace(body.DisplayName)
	if name == "" {
		writeError(w, http.StatusBadRequest, "display name is required")
		return
	}
	phrase := strings.TrimSpace(body.Passphrase)
	if len(phrase) < 6 {
		writeError(w, http.StatusBadRequest, "passphrase must be at least 6 characters")
		return
	}

	homeID := strings.TrimSpace(body.HomeFolderID)
	if homeID == "" || homeID == "new" {
		folderName := strings.TrimSpace(body.NewFolderName)
		if folderName == "" {
			folderName = name
		}
		acc, err := s.db.GetAccount(r.Context(), accountID)
		if err != nil {
			writeError(w, http.StatusNotFound, "account not found")
			return
		}
		existing, err := s.db.FindChildFolder(r.Context(), accountID, acc.RootFolderID, folderName)
		if err == nil && existing != nil {
			homeID = existing.ID
		} else {
			created, err := s.provider.CreateFolder(r.Context(), accountID, acc.RootFolderID, folderName)
			if err != nil {
				writeError(w, http.StatusBadGateway, err.Error())
				return
			}
			homeID = created.ID
		}
	} else {
		f, err := s.db.GetFileMeta(r.Context(), accountID, homeID)
		if err != nil || !f.IsFolder || f.Trashed {
			writeError(w, http.StatusBadRequest, "invalid home folder")
			return
		}
	}

	hash, err := crypto.HashArgon2id(phrase)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}

	canTrash := true
	if body.CanTrashOwn != nil {
		canTrash = *body.CanTrashOwn
	}

	created, err := s.db.CreateMember(r.Context(), model.Member{
		AccountID:      accountID,
		DisplayName:    name,
		HomeFolderID:   homeID,
		AccessMode:     body.AccessMode,
		CanTrashOwn:    canTrash,
		PassphraseHash: hash,
	})
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusCreated, created)
}

func (s *Server) handleUpdateMember(w http.ResponseWriter, r *http.Request) {
	id, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
	if err != nil || id <= 0 {
		writeError(w, http.StatusBadRequest, "invalid member id")
		return
	}
	existing, err := s.db.GetMemberByID(r.Context(), id)
	if errors.Is(err, db.ErrNotFound) {
		writeError(w, http.StatusNotFound, "member not found")
		return
	}
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}

	var body struct {
		DisplayName  *string `json:"displayName"`
		HomeFolderID *string `json:"homeFolderId"`
		AccessMode   *string `json:"accessMode"`
		CanTrashOwn  *bool   `json:"canTrashOwn"`
		Active       *bool   `json:"active"`
		Passphrase   *string `json:"passphrase"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeError(w, http.StatusBadRequest, "invalid payload")
		return
	}

	displayName := existing.DisplayName
	if body.DisplayName != nil && strings.TrimSpace(*body.DisplayName) != "" {
		displayName = strings.TrimSpace(*body.DisplayName)
	}
	homeFolderID := existing.HomeFolderID
	if body.HomeFolderID != nil && strings.TrimSpace(*body.HomeFolderID) != "" {
		target := strings.TrimSpace(*body.HomeFolderID)
		f, err := s.db.GetFileMeta(r.Context(), existing.AccountID, target)
		if err != nil || !f.IsFolder || f.Trashed {
			writeError(w, http.StatusBadRequest, "invalid home folder")
			return
		}
		homeFolderID = target
	}
	accessMode := existing.AccessMode
	if body.AccessMode != nil {
		accessMode = *body.AccessMode
	}
	canTrashOwn := existing.CanTrashOwn
	if body.CanTrashOwn != nil {
		canTrashOwn = *body.CanTrashOwn
	}
	active := existing.Active
	if body.Active != nil {
		active = *body.Active
	}

	var newHash string
	if body.Passphrase != nil && strings.TrimSpace(*body.Passphrase) != "" {
		phrase := strings.TrimSpace(*body.Passphrase)
		if len(phrase) < 6 {
			writeError(w, http.StatusBadRequest, "passphrase must be at least 6 characters")
			return
		}
		h, err := crypto.HashArgon2id(phrase)
		if err != nil {
			writeError(w, http.StatusInternalServerError, err.Error())
			return
		}
		newHash = h
	}

	updated, err := s.db.UpdateMember(r.Context(), id, displayName, homeFolderID, accessMode, canTrashOwn, active, newHash)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, updated)
}

func (s *Server) handleDeleteMember(w http.ResponseWriter, r *http.Request) {
	id, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
	if err != nil || id <= 0 {
		writeError(w, http.StatusBadRequest, "invalid member id")
		return
	}
	if err := s.db.DeleteMember(r.Context(), id); err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
}
