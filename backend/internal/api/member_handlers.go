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

func (s *Server) resolveOrCreateMemberFolder(r *http.Request, accountID int64, folderName string) (string, error) {
	acc, err := s.db.GetAccount(r.Context(), accountID)
	if err != nil {
		return "", err
	}
	existing, err := s.db.FindChildFolder(r.Context(), accountID, acc.RootFolderID, folderName)
	if err == nil && existing != nil {
		return existing.ID, nil
	}
	created, err := s.provider.CreateFolder(r.Context(), accountID, acc.RootFolderID, folderName)
	if err != nil {
		return "", err
	}
	return created.ID, nil
}

func (s *Server) validateFolderIDs(r *http.Request, accountID int64, rawIDs []string) ([]string, error) {
	seen := make(map[string]struct{}, len(rawIDs))
	out := make([]string, 0, len(rawIDs))
	for _, raw := range rawIDs {
		id := strings.TrimSpace(raw)
		if id == "" || id == "root" || id == "new" {
			continue
		}
		if _, dup := seen[id]; dup {
			continue
		}
		f, err := s.db.GetFileMeta(r.Context(), accountID, id)
		if err != nil || !f.IsFolder || f.Trashed {
			return nil, errors.New("one of the selected folders is invalid")
		}
		seen[id] = struct{}{}
		out = append(out, id)
	}
	return out, nil
}

func (s *Server) handleCreateMember(w http.ResponseWriter, r *http.Request) {
	accountID, err := s.resolveAccountID(r)
	if err != nil || accountID == 0 {
		writeError(w, http.StatusBadRequest, "connect a Google Drive account first")
		return
	}

	var body struct {
		DisplayName       string   `json:"displayName"`
		HomeFolderID      string   `json:"homeFolderId"`
		NewFolderName     string   `json:"newFolderName"`
		WritableFolderIDs []string `json:"writableFolderIds"`
		AccessMode        string   `json:"accessMode"`
		CanTrashOwn       *bool    `json:"canTrashOwn"`
		Passphrase        string   `json:"passphrase"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeError(w, http.StatusBadRequest, "invalid payload")
		return
	}

	name := strings.TrimSpace(body.DisplayName)
	if name == "" {
		writeError(w, http.StatusBadRequest, "name is required")
		return
	}
	phrase := strings.TrimSpace(body.Passphrase)
	if len(phrase) < 6 {
		writeError(w, http.StatusBadRequest, "passphrase must be at least 6 characters")
		return
	}

	mode := "sandbox"
	if strings.EqualFold(strings.TrimSpace(body.AccessMode), "readonly") {
		mode = "readonly"
	}

	writableIDs, err := s.validateFolderIDs(r, accountID, body.WritableFolderIDs)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}

	newName := strings.TrimSpace(body.NewFolderName)
	homeID := strings.TrimSpace(body.HomeFolderID)

	if mode == "sandbox" {
		if homeID == "" || homeID == "new" {
			folderName := newName
			if folderName == "" {
				folderName = name
			}
			createdID, err := s.resolveOrCreateMemberFolder(r, accountID, folderName)
			if err != nil {
				writeError(w, http.StatusBadGateway, err.Error())
				return
			}
			homeID = createdID
		} else {
			valid, err := s.validateFolderIDs(r, accountID, []string{homeID})
			if err != nil || len(valid) == 0 {
				writeError(w, http.StatusBadRequest, "invalid folder")
				return
			}
			homeID = valid[0]
		}
		writableIDs = []string{homeID}
	} else {
		if newName != "" {
			createdID, err := s.resolveOrCreateMemberFolder(r, accountID, newName)
			if err != nil {
				writeError(w, http.StatusBadGateway, err.Error())
				return
			}
			writableIDs = append([]string{createdID}, writableIDs...)
		}
		if homeID != "" && homeID != "new" {
			valid, err := s.validateFolderIDs(r, accountID, []string{homeID})
			if err != nil || len(valid) == 0 {
				writeError(w, http.StatusBadRequest, "invalid folder")
				return
			}
			homeID = valid[0]
		} else if len(writableIDs) > 0 {
			homeID = writableIDs[0]
		} else {
			homeID = ""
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
		AccountID:         accountID,
		DisplayName:       name,
		HomeFolderID:      homeID,
		WritableFolderIDs: writableIDs,
		AccessMode:        mode,
		CanTrashOwn:       canTrash,
		PassphraseHash:    hash,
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
		DisplayName       *string   `json:"displayName"`
		HomeFolderID      *string   `json:"homeFolderId"`
		NewFolderName     *string   `json:"newFolderName"`
		WritableFolderIDs *[]string `json:"writableFolderIds"`
		AccessMode        *string   `json:"accessMode"`
		CanTrashOwn       *bool     `json:"canTrashOwn"`
		Active            *bool     `json:"active"`
		Passphrase        *string   `json:"passphrase"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeError(w, http.StatusBadRequest, "invalid payload")
		return
	}

	displayName := existing.DisplayName
	if body.DisplayName != nil && strings.TrimSpace(*body.DisplayName) != "" {
		displayName = strings.TrimSpace(*body.DisplayName)
	}
	accessMode := existing.AccessMode
	if body.AccessMode != nil {
		if strings.EqualFold(strings.TrimSpace(*body.AccessMode), "readonly") {
			accessMode = "readonly"
		} else {
			accessMode = "sandbox"
		}
	}

	writableIDs := existing.WritableFolderIDs
	if body.WritableFolderIDs != nil {
		valid, err := s.validateFolderIDs(r, existing.AccountID, *body.WritableFolderIDs)
		if err != nil {
			writeError(w, http.StatusBadRequest, err.Error())
			return
		}
		writableIDs = valid
	}

	if body.NewFolderName != nil && strings.TrimSpace(*body.NewFolderName) != "" {
		createdID, err := s.resolveOrCreateMemberFolder(r, existing.AccountID, strings.TrimSpace(*body.NewFolderName))
		if err != nil {
			writeError(w, http.StatusBadGateway, err.Error())
			return
		}
		writableIDs = append([]string{createdID}, writableIDs...)
	}

	homeFolderID := existing.HomeFolderID
	if body.HomeFolderID != nil {
		target := strings.TrimSpace(*body.HomeFolderID)
		if target == "" {
			homeFolderID = ""
		} else if target == "new" {
			createdID, err := s.resolveOrCreateMemberFolder(r, existing.AccountID, displayName)
			if err != nil {
				writeError(w, http.StatusBadGateway, err.Error())
				return
			}
			homeFolderID = createdID
		} else {
			valid, err := s.validateFolderIDs(r, existing.AccountID, []string{target})
			if err != nil || len(valid) == 0 {
				writeError(w, http.StatusBadRequest, "invalid folder")
				return
			}
			homeFolderID = valid[0]
		}
	}

	if accessMode == "sandbox" {
		if homeFolderID == "" && len(writableIDs) > 0 {
			homeFolderID = writableIDs[0]
		}
		if homeFolderID == "" {
			writeError(w, http.StatusBadRequest, "sandbox mode requires a folder")
			return
		}
		writableIDs = []string{homeFolderID}
	} else {
		if len(writableIDs) > 0 {
			homeFolderID = writableIDs[0]
		} else {
			homeFolderID = ""
		}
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

	updated, err := s.db.UpdateMember(r.Context(), id, displayName, homeFolderID, writableIDs, accessMode, canTrashOwn, active, newHash)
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
	_ = s.db.DeleteMemberPasskeys(r.Context(), id)
	if err := s.db.DeleteMember(r.Context(), id); err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
}
