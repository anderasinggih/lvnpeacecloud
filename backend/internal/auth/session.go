package auth

import (
	"net/http"
	"sync"
	"time"

	"github.com/go-webauthn/webauthn/webauthn"
	"lvnpeace/backend/internal/crypto"
)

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
	tok, err := crypto.SignToken(m.secret, "owner:"+email, SessionTTL)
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
	c, err := r.Cookie(SessionCookieName)
	if err != nil || c.Value == "" {
		return "", false
	}
	sub, ok := crypto.VerifyToken(m.secret, c.Value)
	if !ok || len(sub) <= 6 || sub[:6] != "owner:" {
		return "", false
	}
	return sub[6:], true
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

// ceremonyStore keeps ephemeral WebAuthn challenge state in memory with automatic expiry.
type ceremonyEntry struct {
	data      webauthn.SessionData
	expiresAt time.Time
}

type ceremonyStore struct {
	mu      sync.Mutex
	entries map[string]ceremonyEntry
}

func newCeremonyStore() *ceremonyStore {
	return &ceremonyStore{entries: make(map[string]ceremonyEntry)}
}

func (s *ceremonyStore) Put(id string, data webauthn.SessionData) {
	s.mu.Lock()
	defer s.mu.Unlock()
	now := time.Now()
	for k, v := range s.entries {
		if now.After(v.expiresAt) {
			delete(s.entries, k)
		}
	}
	s.entries[id] = ceremonyEntry{data: data, expiresAt: now.Add(CeremonyTTL)}
}

func (s *ceremonyStore) Take(id string) (webauthn.SessionData, bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	entry, ok := s.entries[id]
	if !ok {
		return webauthn.SessionData{}, false
	}
	delete(s.entries, id)
	if time.Now().After(entry.expiresAt) {
		return webauthn.SessionData{}, false
	}
	return entry.data, true
}
