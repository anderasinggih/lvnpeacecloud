package api

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/url"
	"strconv"
	"strings"

	"lvnpeace/backend/internal/crypto"
	"lvnpeace/backend/internal/db"
	"lvnpeace/backend/internal/model"
)

func (s *Server) handleAuthStatus(w http.ResponseWriter, r *http.Request) {
	owner, err := s.db.GetOwner(r.Context())
	setupRequired := errors.Is(err, db.ErrNotFound)
	if err != nil && !setupRequired {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}

	principal, authed := s.resolveSessionPrincipal(r)
	passkeyCount := 0
	if !setupRequired {
		if list, err := s.db.ListPasskeys(r.Context()); err == nil {
			passkeyCount = len(list)
		}
	}

	role := ""
	if authed && !setupRequired {
		if principal.IsOwner {
			role = "owner"
		} else {
			role = "member"
		}
	}

	accentColor := "blue"
	if authed && !setupRequired {
		if principal.IsOwner && owner != nil && owner.AccentColor != "" {
			accentColor = owner.AccentColor
		} else if !principal.IsOwner && principal.Member != nil && principal.Member.AccentColor != "" {
			accentColor = principal.Member.AccentColor
		}
	}

	resp := map[string]any{
		"setupRequired":         setupRequired,
		"authenticated":         authed && !setupRequired,
		"role":                  role,
		"accentColor":           accentColor,
		"vaultUnlocked":         authed && !setupRequired && principal.IsOwner && s.auth.Sessions().VerifyVaultUnlock(r),
		"passkeyCount":          passkeyCount,
		"googleOAuthConfigured": s.oauth.Configured(),
		"syncMode":              s.cfg.SyncMode,
	}
	if owner != nil && (principal.IsOwner || !authed) {
		resp["owner"] = map[string]any{
			"email":       owner.OwnerEmail,
			"displayName": owner.DisplayName,
		}
	}
	if authed && !principal.IsOwner && principal.Member != nil {
		resp["member"] = principal.Member
	}
	writeJSON(w, http.StatusOK, resp)
}

func (s *Server) handleAuthSetup(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Email string `json:"email"`
	}
	_ = json.NewDecoder(r.Body).Decode(&body)

	owner, recoveryPhrase, err := s.auth.SetupOwner(r.Context(), body.Email)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	if err := s.issueTrackedOwnerSession(w, r, owner.OwnerEmail, "Setup"); err != nil {
		writeError(w, http.StatusInternalServerError, "failed to create session")
		return
	}

	opts, cid, _ := s.auth.BeginPasskeyRegistration(r.Context(), r, nil)

	writeJSON(w, http.StatusCreated, map[string]any{
		"owner": map[string]string{
			"email":       owner.OwnerEmail,
			"displayName": owner.DisplayName,
		},
		"recoveryPhrase": recoveryPhrase,
		"ceremonyId":     cid,
		"passkeyOptions": opts,
	})
}

func (s *Server) handlePassphraseLogin(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Passphrase string `json:"passphrase"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeError(w, http.StatusBadRequest, "invalid request body")
		return
	}
	raw := strings.TrimSpace(body.Passphrase)
	if raw == "" {
		writeError(w, http.StatusUnauthorized, "invalid passphrase")
		return
	}

	if owner, err := s.auth.VerifyPassphrase(r.Context(), raw); err == nil {
		if err := s.issueTrackedOwnerSession(w, r, owner.OwnerEmail, "Passphrase"); err != nil {
			writeError(w, http.StatusInternalServerError, "failed to create session")
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"ok": true, "role": "owner"})
		return
	}

	if members, err := s.db.ListActiveMembers(r.Context()); err == nil {
		for _, m := range members {
			if crypto.VerifyArgon2id(m.PassphraseHash, raw) {
				mCopy := m
				if err := s.issueTrackedMemberSession(w, r, &mCopy, "Passphrase"); err != nil {
					writeError(w, http.StatusInternalServerError, "failed to create session")
					return
				}
				_ = s.db.TouchMemberLogin(r.Context(), m.ID)
				writeJSON(w, http.StatusOK, map[string]any{"ok": true, "role": "member"})
				return
			}
		}
	}

	writeError(w, http.StatusUnauthorized, "invalid passphrase")
}

func (s *Server) handleRegenerateRecoveryPhrase(w http.ResponseWriter, r *http.Request) {
	phrase, err := s.auth.RegenerateRecoveryPhrase(r.Context())
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"recoveryPhrase": phrase})
}

func normalizeAccentColor(raw string) (string, bool) {
	switch strings.ToLower(strings.TrimSpace(raw)) {
	case "blue", "indigo", "purple", "pink", "orange", "green", "graphite":
		return strings.ToLower(strings.TrimSpace(raw)), true
	default:
		return "", false
	}
}

func (s *Server) handleUpdatePreferences(w http.ResponseWriter, r *http.Request) {
	var body struct {
		AccentColor string `json:"accentColor"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeError(w, http.StatusBadRequest, "invalid request body")
		return
	}
	accent, ok := normalizeAccentColor(body.AccentColor)
	if !ok {
		writeError(w, http.StatusBadRequest, "unsupported accent color")
		return
	}
	principal, authed := s.resolveSessionPrincipal(r)
	if !authed {
		writeError(w, http.StatusUnauthorized, "authentication required")
		return
	}
	if principal.IsOwner {
		if err := s.db.UpdateOwnerAccent(r.Context(), accent); err != nil {
			writeError(w, http.StatusInternalServerError, err.Error())
			return
		}
	} else if principal.Member != nil {
		if err := s.db.UpdateMemberAccent(r.Context(), principal.Member.ID, accent); err != nil {
			writeError(w, http.StatusInternalServerError, err.Error())
			return
		}
	} else {
		writeError(w, http.StatusUnauthorized, "authentication required")
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"accentColor": accent})
}

func (s *Server) handleLogout(w http.ResponseWriter, r *http.Request) {
	if sp, ok := s.auth.Sessions().VerifySession(r); ok && sp.SessionID != "" {
		_ = s.db.RevokeActiveSession(r.Context(), sp.SessionID)
		s.sessionTouches.Delete(sp.SessionID)
	}
	s.auth.Sessions().ClearOwnerSession(w)
	writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
}

func (s *Server) handleVaultUnlockPassphrase(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Passphrase string `json:"passphrase"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeError(w, http.StatusBadRequest, "invalid request body")
		return
	}
	owner, err := s.auth.VerifyPassphrase(r.Context(), body.Passphrase)
	if err != nil {
		writeError(w, http.StatusUnauthorized, "invalid recovery phrase")
		return
	}
	if err := s.auth.Sessions().SetVaultUnlock(w, owner.OwnerEmail); err != nil {
		writeError(w, http.StatusInternalServerError, "failed to unlock vault")
		return
	}
	s.logSecurityEvent(r, "Owner", "vault_unlocked", "Passphrase")
	writeJSON(w, http.StatusOK, map[string]bool{"vaultUnlocked": true})
}

func (s *Server) handleVaultUnlockPasskeyBegin(w http.ResponseWriter, r *http.Request) {
	opts, cid, err := s.auth.BeginPasskeyLogin(r.Context(), r, true)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"ceremonyId": cid,
		"options":    opts,
	})
}

func (s *Server) handleVaultUnlockPasskeyFinish(w http.ResponseWriter, r *http.Request) {
	cid := r.URL.Query().Get("ceremonyId")
	res, err := s.auth.FinishPasskeyLogin(r.Context(), cid, r, true)
	if err != nil || res.Owner == nil {
		msg := "owner passkey required"
		if err != nil {
			msg = err.Error()
		}
		writeError(w, http.StatusUnauthorized, msg)
		return
	}
	if err := s.auth.Sessions().SetVaultUnlock(w, res.Owner.OwnerEmail); err != nil {
		writeError(w, http.StatusInternalServerError, "failed to unlock vault")
		return
	}
	s.logSecurityEvent(r, "Owner", "vault_unlocked", "Passkey")
	writeJSON(w, http.StatusOK, map[string]bool{"vaultUnlocked": true})
}

func (s *Server) handleVaultLock(w http.ResponseWriter, r *http.Request) {
	s.auth.Sessions().ClearVaultUnlock(w)
	writeJSON(w, http.StatusOK, map[string]bool{"vaultUnlocked": false})
}

func (s *Server) handleListPasskeys(w http.ResponseWriter, r *http.Request) {
	p := principalFromRequest(r)
	var (
		list any
		err  error
	)
	if !p.IsOwner && p.Member != nil {
		list, err = s.db.ListMemberPasskeys(r.Context(), p.Member.ID)
	} else {
		list, err = s.db.ListOwnerPasskeys(r.Context())
	}
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"passkeys": list})
}

func (s *Server) handleDeletePasskey(w http.ResponseWriter, r *http.Request) {
	id, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
	if err != nil {
		writeError(w, http.StatusBadRequest, "invalid passkey id")
		return
	}
	p := principalFromRequest(r)
	var memberID *int64
	if !p.IsOwner && p.Member != nil {
		mid := p.Member.ID
		memberID = &mid
	}
	if err := s.db.DeletePasskeyForPrincipal(r.Context(), id, memberID); err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	actor := "Owner"
	if !p.IsOwner && p.Member != nil {
		actor = p.Member.DisplayName
	}
	s.logSecurityEvent(r, actor, "passkey_deleted", "Passkey #"+strconv.FormatInt(id, 10))
	writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
}

func (s *Server) handleBeginPasskeyRegister(w http.ResponseWriter, r *http.Request) {
	p := principalFromRequest(r)
	var member *model.Member
	if !p.IsOwner {
		member = p.Member
	}
	opts, cid, err := s.auth.BeginPasskeyRegistration(r.Context(), r, member)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"ceremonyId": cid,
		"options":    opts,
	})
}

func (s *Server) handleFinishPasskeyRegister(w http.ResponseWriter, r *http.Request) {
	cid := r.URL.Query().Get("ceremonyId")
	name := r.URL.Query().Get("name")
	p := principalFromRequest(r)
	var member *model.Member
	if !p.IsOwner {
		member = p.Member
	}
	rec, err := s.auth.FinishPasskeyRegistration(r.Context(), cid, name, r, member)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	actor := "Owner"
	if !p.IsOwner && p.Member != nil {
		actor = p.Member.DisplayName
	}
	s.logSecurityEvent(r, actor, "passkey_added", rec.Name)
	writeJSON(w, http.StatusCreated, rec)
}

func (s *Server) handleBeginPasskeyLogin(w http.ResponseWriter, r *http.Request) {
	opts, cid, err := s.auth.BeginPasskeyLogin(r.Context(), r, false)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"ceremonyId": cid,
		"options":    opts,
	})
}

func (s *Server) handleFinishPasskeyLogin(w http.ResponseWriter, r *http.Request) {
	cid := r.URL.Query().Get("ceremonyId")
	res, err := s.auth.FinishPasskeyLogin(r.Context(), cid, r, false)
	if err != nil {
		writeError(w, http.StatusUnauthorized, err.Error())
		return
	}
	if res.Member != nil {
		if err := s.issueTrackedMemberSession(w, r, res.Member, "Passkey"); err != nil {
			writeError(w, http.StatusInternalServerError, "failed to create session")
			return
		}
		_ = s.db.TouchMemberLogin(r.Context(), res.Member.ID)
		writeJSON(w, http.StatusOK, map[string]any{"ok": true, "role": "member"})
		return
	}
	if err := s.issueTrackedOwnerSession(w, r, res.Owner.OwnerEmail, "Passkey"); err != nil {
		writeError(w, http.StatusInternalServerError, "failed to create session")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "role": "owner"})
}

func (s *Server) requestBaseURL(r *http.Request) string {
	host := strings.TrimSpace(r.Header.Get("X-Forwarded-Host"))
	if host == "" {
		host = strings.TrimSpace(r.Host)
	}
	if idx := strings.IndexByte(host, ','); idx > 0 {
		host = strings.TrimSpace(host[:idx])
	}
	if host == "" || strings.HasPrefix(host, "localhost") || strings.HasPrefix(host, "127.0.0.1") {
		return strings.TrimRight(s.cfg.BaseURL, "/")
	}
	scheme := "https"
	if proto := strings.ToLower(strings.TrimSpace(r.Header.Get("X-Forwarded-Proto"))); proto == "http" || proto == "https" {
		scheme = proto
	} else if r.TLS == nil && !s.cfg.CookieSecure {
		scheme = "http"
	}
	return scheme + "://" + host
}

func (s *Server) resolveOAuthOrigins(r *http.Request) (callbackURL, frontendURL string) {
	base := s.requestBaseURL(r)
	if base == "" || base == strings.TrimRight(s.cfg.BaseURL, "/") && (strings.HasPrefix(r.Host, "localhost") || strings.HasPrefix(r.Host, "127.0.0.1")) {
		return s.cfg.GoogleRedirectURL, strings.TrimRight(s.cfg.FrontendURL, "/")
	}
	return base + "/auth/google/callback", base
}

func (s *Server) handleGoogleOwnerLogin(w http.ResponseWriter, r *http.Request) {
	if !s.oauth.Configured() {
		writeError(w, http.StatusServiceUnavailable, "Google OAuth is not configured in .env")
		return
	}
	nonce, err := crypto.RandomHex(16)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	state := "login:" + nonce
	callbackURL, _ := s.resolveOAuthOrigins(r)
	s.auth.Sessions().SetOAuthState(w, state)
	http.Redirect(w, r, s.oauth.OwnerLoginURL(state, callbackURL), http.StatusFound)
}

func (s *Server) handleGoogleConnectDrive(w http.ResponseWriter, r *http.Request) {
	if !s.oauth.Configured() {
		writeError(w, http.StatusServiceUnavailable, "Google OAuth is not configured in .env")
		return
	}
	nonce, err := crypto.RandomHex(16)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	state := "connect:" + nonce
	callbackURL, _ := s.resolveOAuthOrigins(r)
	s.auth.Sessions().SetOAuthState(w, state)
	http.Redirect(w, r, s.oauth.DriveConnectURL(state, callbackURL), http.StatusFound)
}

func (s *Server) handleGoogleCallback(w http.ResponseWriter, r *http.Request) {
	callbackURL, frontendURL := s.resolveOAuthOrigins(r)
	expectedState := s.auth.Sessions().ConsumeOAuthState(w, r)
	gotState := r.URL.Query().Get("state")
	if expectedState == "" || gotState != expectedState {
		http.Redirect(w, r, frontendURL+"/?error=invalid_oauth_state", http.StatusFound)
		return
	}
	code := r.URL.Query().Get("code")
	if code == "" {
		http.Redirect(w, r, frontendURL+"/?error=oauth_cancelled", http.StatusFound)
		return
	}

	isConnect := strings.HasPrefix(gotState, "connect:")
	tok, info, err := s.oauth.ExchangeCode(r.Context(), code, isConnect, callbackURL)
	if err != nil {
		http.Redirect(w, r, frontendURL+"/?error="+url.QueryEscape(err.Error()), http.StatusFound)
		return
	}

	if isConnect {
		if _, ok := s.auth.Sessions().VerifyOwnerSession(r); !ok {
			http.Redirect(w, r, frontendURL+"/?error=session_expired", http.StatusFound)
			return
		}
		acc, err := s.oauth.SaveAccountToken(r.Context(), info, tok)
		if err != nil {
			http.Redirect(w, r, frontendURL+"/?error="+url.QueryEscape(err.Error()), http.StatusFound)
			return
		}
		go func(accountID int64) {
			_ = s.provider.FullSync(context.Background(), accountID)
		}(acc.ID)
		http.Redirect(w, r, frontendURL+"/?connected="+strconv.FormatInt(acc.ID, 10), http.StatusFound)
		return
	}

	owner, err := s.db.GetOwner(r.Context())
	if err != nil {
		http.Redirect(w, r, frontendURL+"/?error=setup_required", http.StatusFound)
		return
	}
	if !strings.EqualFold(info.Email, owner.OwnerEmail) {
		http.Redirect(w, r, frontendURL+"/?error=unauthorized_google_account", http.StatusFound)
		return
	}
	if err := s.issueTrackedOwnerSession(w, r, owner.OwnerEmail, "Google"); err != nil {
		http.Redirect(w, r, frontendURL+"/?error=session_error", http.StatusFound)
		return
	}
	http.Redirect(w, r, frontendURL+"/", http.StatusFound)
}
