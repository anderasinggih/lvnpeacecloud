package api

import (
	"context"
	"net/http"

	"lvnpeace/backend/internal/model"
)

type requestPrincipal struct {
	IsOwner   bool
	Member    *model.Member
	SessionID string
}

type principalCtxKey struct{}

func principalFromRequest(r *http.Request) requestPrincipal {
	if p, ok := r.Context().Value(principalCtxKey{}).(requestPrincipal); ok {
		return p
	}
	return requestPrincipal{IsOwner: true}
}

func (s *Server) resolveSessionPrincipal(r *http.Request) (requestPrincipal, bool) {
	sp, ok := s.auth.Sessions().VerifySession(r)
	if !ok {
		return requestPrincipal{}, false
	}
	if sp.SessionID != "" {
		active, err := s.db.IsSessionActive(r.Context(), sp.SessionID)
		if err != nil || !active {
			return requestPrincipal{}, false
		}
		s.touchSessionThrottled(sp.SessionID, clientIP(r))
	}
	if sp.IsOwner {
		return requestPrincipal{IsOwner: true, SessionID: sp.SessionID}, true
	}
	m, err := s.db.GetMemberByID(r.Context(), sp.MemberID)
	if err != nil || !m.Active {
		return requestPrincipal{}, false
	}
	return requestPrincipal{IsOwner: false, Member: m, SessionID: sp.SessionID}, true
}

func (s *Server) requireAuth(next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		p, ok := s.resolveSessionPrincipal(r)
		if !ok {
			writeError(w, http.StatusUnauthorized, "authentication required")
			return
		}
		ctx := context.WithValue(r.Context(), principalCtxKey{}, p)
		next(w, r.WithContext(ctx))
	}
}

func (s *Server) requireOwner(next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		p, ok := s.resolveSessionPrincipal(r)
		if !ok {
			writeError(w, http.StatusUnauthorized, "authentication required")
			return
		}
		if !p.IsOwner {
			writeError(w, http.StatusForbidden, "owner access required")
			return
		}
		ctx := context.WithValue(r.Context(), principalCtxKey{}, p)
		next(w, r.WithContext(ctx))
	}
}

func (s *Server) isSandboxMember(r *http.Request) (*model.Member, bool) {
	p := principalFromRequest(r)
	if !p.IsOwner && p.Member != nil && p.Member.AccessMode == "sandbox" && p.Member.HomeFolderID != "" {
		return p.Member, true
	}
	return nil, false
}

func (s *Server) effectiveFolderIDForMember(r *http.Request, folderID string) string {
	if m, ok := s.isSandboxMember(r); ok {
		if folderID == "" || folderID == "root" {
			return m.HomeFolderID
		}
	}
	return folderID
}

func (s *Server) isInsideWritableFolders(ctx context.Context, accountID int64, itemID string, m *model.Member) (inside bool, isRoot bool) {
	if itemID == "" || itemID == "root" || m == nil {
		return false, false
	}
	roots := m.EffectiveWritableFolders()
	for _, rootID := range roots {
		if itemID == rootID {
			return true, true
		}
	}
	for _, rootID := range roots {
		if ok, err := s.db.IsDescendantOf(ctx, accountID, itemID, rootID); err == nil && ok {
			return true, false
		}
	}
	return false, false
}

func (s *Server) writableSubtreeSet(ctx context.Context, accountID int64, m *model.Member) (map[string]struct{}, map[string]struct{}) {
	roots := m.EffectiveWritableFolders()
	rootSet := make(map[string]struct{}, len(roots))
	allowed := make(map[string]struct{})
	for _, rootID := range roots {
		rootSet[rootID] = struct{}{}
		sub, err := s.db.ListSubtreeIDs(ctx, accountID, rootID)
		if err != nil {
			continue
		}
		for id := range sub {
			allowed[id] = struct{}{}
		}
	}
	return allowed, rootSet
}

func (s *Server) canReadItem(w http.ResponseWriter, r *http.Request, accountID int64, itemID string) bool {
	p := principalFromRequest(r)
	if p.IsOwner {
		return s.requireVaultForItem(w, r, accountID, itemID)
	}
	m := p.Member
	if m == nil || accountID != m.AccountID {
		writeError(w, http.StatusForbidden, "access denied")
		return false
	}
	resolved := s.effectiveFolderIDForMember(r, itemID)
	if resolved != "" && resolved != "root" {
		if f, err := s.db.GetFileMeta(r.Context(), accountID, resolved); err == nil && f.Trashed {
			writeError(w, http.StatusForbidden, "access denied")
			return false
		}
		if protected, err := s.db.IsPathProtected(r.Context(), accountID, resolved); err == nil && protected {
			writeError(w, http.StatusForbidden, "folder is restricted")
			return false
		}
	}
	if m.AccessMode == "sandbox" {
		if resolved == "" || resolved == "root" || resolved == m.HomeFolderID {
			return true
		}
		ok, err := s.db.IsDescendantOf(r.Context(), accountID, resolved, m.HomeFolderID)
		if err != nil || !ok {
			writeError(w, http.StatusForbidden, "outside assigned folder")
			return false
		}
	}
	return true
}

func (s *Server) canWriteFolder(w http.ResponseWriter, r *http.Request, accountID int64, folderID string) (string, bool) {
	p := principalFromRequest(r)
	if p.IsOwner {
		if !s.requireVaultForItem(w, r, accountID, folderID) {
			return "", false
		}
		return folderID, true
	}
	m := p.Member
	if m == nil || accountID != m.AccountID {
		writeError(w, http.StatusForbidden, "access denied")
		return "", false
	}
	resolved := s.effectiveFolderIDForMember(r, folderID)
	if resolved == "" || resolved == "root" {
		writeError(w, http.StatusForbidden, "you can only add or edit inside your allowed folders")
		return "", false
	}
	if protected, err := s.db.IsPathProtected(r.Context(), accountID, resolved); err == nil && protected {
		writeError(w, http.StatusForbidden, "folder is restricted")
		return "", false
	}
	inside, _ := s.isInsideWritableFolders(r.Context(), accountID, resolved, m)
	if !inside {
		writeError(w, http.StatusForbidden, "you can only add or edit inside your allowed folders")
		return "", false
	}
	return resolved, true
}

func (s *Server) canMutateItem(w http.ResponseWriter, r *http.Request, accountID int64, itemID string, isTrash bool) bool {
	p := principalFromRequest(r)
	if p.IsOwner {
		return s.requireVaultForItem(w, r, accountID, itemID)
	}
	m := p.Member
	if m == nil || accountID != m.AccountID {
		writeError(w, http.StatusForbidden, "access denied")
		return false
	}
	if itemID == "" || itemID == "root" {
		writeError(w, http.StatusForbidden, "cannot modify root folder")
		return false
	}
	if f, err := s.db.GetFileMeta(r.Context(), accountID, itemID); err == nil && f.Trashed {
		writeError(w, http.StatusForbidden, "trash is owner-only")
		return false
	}
	if protected, err := s.db.IsPathProtected(r.Context(), accountID, itemID); err == nil && protected {
		writeError(w, http.StatusForbidden, "folder is restricted")
		return false
	}
	inside, isRoot := s.isInsideWritableFolders(r.Context(), accountID, itemID, m)
	if !inside || isRoot {
		writeError(w, http.StatusForbidden, "you can only edit items inside your allowed folders")
		return false
	}
	if isTrash && !m.CanTrashOwn {
		writeError(w, http.StatusForbidden, "deleting items is disabled for your account")
		return false
	}
	return true
}

func (s *Server) applyMemberCapabilities(ctx context.Context, p requestPrincipal, accountID int64, files []model.FileRecord) {
	if p.IsOwner || p.Member == nil || len(files) == 0 {
		return
	}
	m := p.Member
	allowed, rootSet := s.writableSubtreeSet(ctx, accountID, m)
	for i := range files {
		_, inside := allowed[files[i].ID]
		_, isRoot := rootSet[files[i].ID]
		editable := inside && !isRoot
		files[i].CanRename = editable && files[i].CanRename
		files[i].CanMove = editable && files[i].CanMove
		files[i].CanTrash = editable && m.CanTrashOwn && files[i].CanTrash
		files[i].CanDelete = false
	}
}
