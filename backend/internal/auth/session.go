package auth

import (
	"net/http"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/go-webauthn/webauthn/webauthn"
	"lvnpeace/backend/internal/crypto"
)

type SessionPrincipal struct {
	IsOwner    bool
	OwnerEmail string
	MemberID   int64
	SessionID  string
}

const (
	SessionCookieName = "lvn_session"
	VaultCookieName   = "lvn_vault"
	ShareCookiePrefix = "lvn_share_"
	OAuthStateCookie  = "lvn_oauth_state"
	SessionTTL        = 30 * 24 * time.Hour
	VaultUnlockTTL    = 15 * time.Minute
	ShareUnlockTTL    = 24 * time.Hour
	CeremonyTTL       = 5 * time.Minute
)

type SessionManager struct {
	secret string
	secure bool
}

func NewSessionManager(secret string, secure bool) *SessionManager {
	return &SessionManager{secret: secret, secure: secure}
}

func (m *SessionManager) SetOwnerSession(w http.ResponseWriter, email string) error {
	return m.SetOwnerSessionWithID(w, email, "")
}

func (m *SessionManager) SetOwnerSessionWithID(w http.ResponseWriter, email, sessionID string) error {
	sub := "owner:" + email
	if sessionID != "" {
		sub += "|" + sessionID
	}
	tok, err := crypto.SignToken(m.secret, sub, SessionTTL)
	if err != nil {
		return err
	}
	http.SetCookie(w, &http.Cookie{
		Name:     SessionCookieName,
		Value:    tok,
		Path:     "/",
		HttpOnly: true,
		Secure:   m.secure,
		SameSite: http.SameSiteLaxMode,
		MaxAge:   int(SessionTTL.Seconds()),
	})
	return nil
}

func (m *SessionManager) SetMemberSession(w http.ResponseWriter, memberID int64) error {
	return m.SetMemberSessionWithID(w, memberID, "")
}

func (m *SessionManager) SetMemberSessionWithID(w http.ResponseWriter, memberID int64, sessionID string) error {
	sub := "member:" + strconv.FormatInt(memberID, 10)
	if sessionID != "" {
		sub += "|" + sessionID
	}
	tok, err := crypto.SignToken(m.secret, sub, SessionTTL)
	if err != nil {
		return err
	}
	m.ClearVaultUnlock(w)
	http.SetCookie(w, &http.Cookie{
		Name:     SessionCookieName,
		Value:    tok,
		Path:     "/",
		HttpOnly: true,
		Secure:   m.secure,
		SameSite: http.SameSiteLaxMode,
		MaxAge:   int(SessionTTL.Seconds()),
	})
	return nil
}

func splitSessionSub(raw string) (val string, sid string) {
	if idx := strings.LastIndex(raw, "|"); idx > 0 {
		return raw[:idx], raw[idx+1:]
	}
	return raw, ""
}

func (m *SessionManager) VerifySession(r *http.Request) (SessionPrincipal, bool) {
	c, err := r.Cookie(SessionCookieName)
	if err != nil || c.Value == "" {
		return SessionPrincipal{}, false
	}
	sub, ok := crypto.VerifyToken(m.secret, c.Value)
	if !ok {
		return SessionPrincipal{}, false
	}
	if strings.HasPrefix(sub, "owner:") && len(sub) > 6 {
		email, sid := splitSessionSub(sub[6:])
		return SessionPrincipal{IsOwner: true, OwnerEmail: email, SessionID: sid}, true
	}
	if strings.HasPrefix(sub, "member:") && len(sub) > 7 {
		rawID, sid := splitSessionSub(sub[7:])
		id, err := strconv.ParseInt(rawID, 10, 64)
		if err == nil && id > 0 {
			return SessionPrincipal{IsOwner: false, MemberID: id, SessionID: sid}, true
		}
	}
	return SessionPrincipal{}, false
}

func (m *SessionManager) ClearOwnerSession(w http.ResponseWriter) {
	http.SetCookie(w, &http.Cookie{
		Name:     SessionCookieName,
		Value:    "",
		Path:     "/",
		HttpOnly: true,
		Secure:   m.secure,
		SameSite: http.SameSiteLaxMode,
		MaxAge:   -1,
	})
	m.ClearVaultUnlock(w)
}

func (m *SessionManager) SetVaultUnlock(w http.ResponseWriter, email string) error {
	tok, err := crypto.SignToken(m.secret, "vault:"+email, VaultUnlockTTL)
	if err != nil {
		return err
	}
	http.SetCookie(w, &http.Cookie{
		Name:     VaultCookieName,
		Value:    tok,
		Path:     "/",
		HttpOnly: true,
		Secure:   m.secure,
		SameSite: http.SameSiteLaxMode,
		MaxAge:   int(VaultUnlockTTL.Seconds()),
	})
	return nil
}

func (m *SessionManager) ClearVaultUnlock(w http.ResponseWriter) {
	http.SetCookie(w, &http.Cookie{
		Name:     VaultCookieName,
		Value:    "",
		Path:     "/",
		HttpOnly: true,
		Secure:   m.secure,
		SameSite: http.SameSiteLaxMode,
		MaxAge:   -1,
	})
}

func (m *SessionManager) VerifyVaultUnlock(r *http.Request) bool {
	ownerEmail, ok := m.VerifyOwnerSession(r)
	if !ok {
		return false
	}
	c, err := r.Cookie(VaultCookieName)
	if err != nil || c.Value == "" {
		return false
	}
	sub, valid := crypto.VerifyToken(m.secret, c.Value)
	return valid && sub == "vault:"+ownerEmail
}

func (m *SessionManager) VerifyOwnerSession(r *http.Request) (string, bool) {
	sp, ok := m.VerifySession(r)
	if !ok || !sp.IsOwner || sp.OwnerEmail == "" {
		return "", false
	}
	return sp.OwnerEmail, true
}

func (m *SessionManager) SetShareUnlock(w http.ResponseWriter, slug string) error {
	tok, err := crypto.SignToken(m.secret, "share:"+slug, ShareUnlockTTL)
	if err != nil {
		return err
	}
	http.SetCookie(w, &http.Cookie{
		Name:     ShareCookiePrefix + slug,
		Value:    tok,
		Path:     "/",
		HttpOnly: true,
		Secure:   m.secure,
		SameSite: http.SameSiteLaxMode,
		MaxAge:   int(ShareUnlockTTL.Seconds()),
	})
	return nil
}

func (m *SessionManager) VerifyShareUnlock(r *http.Request, slug string) bool {
	c, err := r.Cookie(ShareCookiePrefix + slug)
	if err != nil || c.Value == "" {
		return false
	}
	sub, ok := crypto.VerifyToken(m.secret, c.Value)
	return ok && sub == "share:"+slug
}

func (m *SessionManager) SetOAuthState(w http.ResponseWriter, state string) {
	http.SetCookie(w, &http.Cookie{
		Name:     OAuthStateCookie,
		Value:    state,
		Path:     "/",
		HttpOnly: true,
		Secure:   m.secure,
		SameSite: http.SameSiteLaxMode,
		MaxAge:   600,
	})
}

func (m *SessionManager) ConsumeOAuthState(w http.ResponseWriter, r *http.Request) string {
	c, err := r.Cookie(OAuthStateCookie)
	http.SetCookie(w, &http.Cookie{
		Name:     OAuthStateCookie,
		Value:    "",
		Path:     "/",
		HttpOnly: true,
		Secure:   m.secure,
		SameSite: http.SameSiteLaxMode,
		MaxAge:   -1,
	})
	if err != nil {
		return ""
	}
	return c.Value
}

type ceremonyEntry struct {
	data      webauthn.SessionData
	rpID      string
	origin    string
	expiresAt time.Time
}

type ceremonyStore struct {
	mu      sync.Mutex
	entries map[string]ceremonyEntry
}

func newCeremonyStore() *ceremonyStore {
	return &ceremonyStore{entries: make(map[string]ceremonyEntry)}
}

func (s *ceremonyStore) Put(id string, data webauthn.SessionData, rpID, origin string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	now := time.Now()
	for k, v := range s.entries {
		if now.After(v.expiresAt) {
			delete(s.entries, k)
		}
	}
	s.entries[id] = ceremonyEntry{data: data, rpID: rpID, origin: origin, expiresAt: now.Add(CeremonyTTL)}
}

func (s *ceremonyStore) Take(id string) (ceremonyEntry, bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	entry, ok := s.entries[id]
	if !ok {
		return ceremonyEntry{}, false
	}
	delete(s.entries, id)
	if time.Now().After(entry.expiresAt) {
		return ceremonyEntry{}, false
	}
	return entry, true
}
