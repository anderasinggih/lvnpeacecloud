package auth

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net"
	"net/http"
	"net/url"
	"strings"
	"time"

	"github.com/go-webauthn/webauthn/protocol"
	"github.com/go-webauthn/webauthn/webauthn"
	"lvnpeace/backend/internal/config"
	"lvnpeace/backend/internal/crypto"
	"lvnpeace/backend/internal/db"
	"lvnpeace/backend/internal/model"
)

type Service struct {
	db         *db.DB
	rpName     string
	rpID       string
	rpOrigins  []string
	sessions   *SessionManager
	ceremonies *ceremonyStore
	ownerEmail string
}

type LoginResult struct {
	Owner  *model.Owner
	Member *model.Member
}

type waUser struct {
	id          []byte
	name        string
	displayName string
	creds       []webauthn.Credential
}

func (u *waUser) WebAuthnID() []byte                         { return u.id }
func (u *waUser) WebAuthnName() string                       { return u.name }
func (u *waUser) WebAuthnDisplayName() string                { return u.displayName }
func (u *waUser) WebAuthnCredentials() []webauthn.Credential { return u.creds }

func NewService(cfg config.Config, database *db.DB) (*Service, error) {
	rpName := strings.TrimSpace(cfg.WebAuthnRPName)
	if rpName == "" {
		rpName = "LVN Cloud"
	}
	return &Service{
		db:         database,
		rpName:     rpName,
		rpID:       strings.ToLower(strings.TrimSpace(cfg.WebAuthnRPID)),
		rpOrigins:  cfg.WebAuthnOrigins,
		sessions:   NewSessionManager(cfg.SessionSecret, cfg.CookieSecure),
		ceremonies: newCeremonyStore(),
		ownerEmail: cfg.OwnerGoogleEmail,
	}, nil
}

func (s *Service) buildWebAuthn(rpID, origin string) (*webauthn.WebAuthn, error) {
	origins := make([]string, 0, len(s.rpOrigins)+1)
	seen := make(map[string]struct{})
	addOrigin := func(o string) {
		o = strings.TrimRight(strings.TrimSpace(o), "/")
		if o == "" {
			return
		}
		if _, ok := seen[o]; !ok {
			seen[o] = struct{}{}
			origins = append(origins, o)
		}
	}
	addOrigin(origin)
	for _, o := range s.rpOrigins {
		if u, err := url.Parse(o); err == nil {
			h := strings.ToLower(u.Hostname())
			if h == rpID || strings.HasSuffix(h, "."+rpID) {
				addOrigin(o)
			}
		}
	}
	requireRK := true
	return webauthn.New(&webauthn.Config{
		RPDisplayName: s.rpName,
		RPID:          rpID,
		RPOrigins:     origins,
		AuthenticatorSelection: protocol.AuthenticatorSelection{
			AuthenticatorAttachment: protocol.Platform,
			ResidentKey:             protocol.ResidentKeyRequirementRequired,
			RequireResidentKey:      &requireRK,
			UserVerification:        protocol.VerificationRequired,
		},
		Timeouts: webauthn.TimeoutsConfig{
			Login:        webauthn.TimeoutConfig{Enforce: true, Timeout: CeremonyTTL},
			Registration: webauthn.TimeoutConfig{Enforce: true, Timeout: CeremonyTTL},
		},
	})
}

func (s *Service) resolveRPForRequest(r *http.Request) (rpID string, origin string, err error) {
	if r != nil {
		origin = strings.TrimRight(strings.TrimSpace(r.Header.Get("Origin")), "/")
		if origin == "" && r.Host != "" {
			scheme := "https"
			if proto := strings.TrimSpace(r.Header.Get("X-Forwarded-Proto")); proto != "" {
				scheme = strings.ToLower(strings.Split(proto, ",")[0])
			} else if r.TLS == nil && (strings.HasPrefix(r.Host, "localhost") || strings.HasPrefix(r.Host, "127.0.0.1")) {
				scheme = "http"
			}
			origin = scheme + "://" + r.Host
		}
	}

	host := ""
	if origin != "" {
		if u, parseErr := url.Parse(origin); parseErr == nil {
			host = strings.ToLower(u.Hostname())
		}
	}

	if host != "" && net.ParseIP(host) != nil {
		return "", "", errors.New("passkeys require a domain name (not an IP address)")
	}

	reqHost := ""
	if r != nil && r.Host != "" {
		if h, _, splitErr := net.SplitHostPort(r.Host); splitErr == nil {
			reqHost = strings.ToLower(h)
		} else {
			reqHost = strings.ToLower(r.Host)
		}
	}

	if host != "" && reqHost != "" && host != reqHost && !strings.HasSuffix(host, "."+reqHost) {
		originTrusted := false
		for _, o := range s.rpOrigins {
			if strings.EqualFold(strings.TrimRight(o, "/"), origin) {
				originTrusted = true
				break
			}
		}
		if !originTrusted {
			return "", "", errors.New("untrusted passkey origin")
		}
	}

	if host == "" {
		rpID = s.rpID
		if origin == "" && len(s.rpOrigins) > 0 {
			origin = s.rpOrigins[0]
		}
	} else if s.rpID != "" && (host == s.rpID || strings.HasSuffix(host, "."+s.rpID)) {
		rpID = s.rpID
	} else {
		rpID = host
	}

	if rpID == "" {
		rpID = "localhost"
	}
	return rpID, origin, nil
}

func (s *Service) Sessions() *SessionManager {
	return s.sessions
}

func (s *Service) SetupOwner(ctx context.Context, email string) (*model.Owner, string, error) {
	if _, err := s.db.GetOwner(ctx); err == nil {
		return nil, "", errors.New("owner already configured")
	}
	email = strings.ToLower(strings.TrimSpace(email))
	if email == "" {
		email = s.ownerEmail
	}
	if s.ownerEmail != "" && email != s.ownerEmail {
		return nil, "", fmt.Errorf("owner email must match OWNER_GOOGLE_EMAIL (%s)", s.ownerEmail)
	}
	displayName := "Owner"
	if email != "" {
		displayName = strings.Split(email, "@")[0]
	} else {
		email = "owner@lvn.local"
	}

	handle, err := crypto.RandomBytes(32)
	if err != nil {
		return nil, "", err
	}
	phrase, err := crypto.GenerateRecoveryPhrase()
	if err != nil {
		return nil, "", err
	}
	hash, err := crypto.HashArgon2id(phrase)
	if err != nil {
		return nil, "", err
	}
	owner, err := s.db.CreateOwner(ctx, handle, email, displayName, hash)
	if err != nil {
		return nil, "", err
	}
	return owner, phrase, nil
}

func (s *Service) VerifyPassphrase(ctx context.Context, passphrase string) (*model.Owner, error) {
	owner, err := s.db.GetOwner(ctx)
	if err != nil {
		return nil, err
	}
	normalized := crypto.NormalizePhrase(passphrase)
	if !crypto.VerifyArgon2id(owner.PassphraseHash, normalized) {
		return nil, errors.New("invalid recovery phrase")
	}
	return owner, nil
}

func (s *Service) RegenerateRecoveryPhrase(ctx context.Context) (string, error) {
	phrase, err := crypto.GenerateRecoveryPhrase()
	if err != nil {
		return "", err
	}
	hash, err := crypto.HashArgon2id(phrase)
	if err != nil {
		return "", err
	}
	if err := s.db.UpdateOwnerPassphrase(ctx, hash); err != nil {
		return "", err
	}
	return phrase, nil
}

func decodeCredentials(records []model.PasskeyRecord) []webauthn.Credential {
	creds := make([]webauthn.Credential, 0, len(records))
	for _, rec := range records {
		var c webauthn.Credential
		if err := json.Unmarshal(rec.CredentialJSON, &c); err != nil {
			continue
		}
		creds = append(creds, c)
	}
	return creds
}

func (s *Service) loadRegistrationUser(ctx context.Context, member *model.Member) (*waUser, error) {
	if member != nil {
		records, err := s.db.ListMemberPasskeys(ctx, member.ID)
		if err != nil {
			return nil, err
		}
		return &waUser{
			id:          []byte(fmt.Sprintf("lvn-member-%d", member.ID)),
			name:        member.DisplayName,
			displayName: member.DisplayName,
			creds:       decodeCredentials(records),
		}, nil
	}
	owner, err := s.db.GetOwner(ctx)
	if err != nil {
		return nil, err
	}
	records, err := s.db.ListOwnerPasskeys(ctx)
	if err != nil {
		return nil, err
	}
	return &waUser{
		id:          owner.UserHandle,
		name:        owner.OwnerEmail,
		displayName: owner.DisplayName,
		creds:       decodeCredentials(records),
	}, nil
}

func (s *Service) loadLoginUser(ctx context.Context, ownerOnly bool) (*waUser, *model.Owner, error) {
	owner, err := s.db.GetOwner(ctx)
	if err != nil {
		return nil, nil, err
	}
	var records []model.PasskeyRecord
	if ownerOnly {
		records, err = s.db.ListOwnerPasskeys(ctx)
	} else {
		records, err = s.db.ListPasskeys(ctx)
	}
	if err != nil {
		return nil, nil, err
	}
	return &waUser{
		id:          owner.UserHandle,
		name:        owner.OwnerEmail,
		displayName: owner.DisplayName,
		creds:       decodeCredentials(records),
	}, owner, nil
}

func (s *Service) BeginPasskeyRegistration(ctx context.Context, r *http.Request, member *model.Member) (*protocol.CredentialCreation, string, error) {
	rpID, origin, err := s.resolveRPForRequest(r)
	if err != nil {
		return nil, "", err
	}
	wa, err := s.buildWebAuthn(rpID, origin)
	if err != nil {
		return nil, "", err
	}
	user, err := s.loadRegistrationUser(ctx, member)
	if err != nil {
		return nil, "", err
	}
	creation, sess, err := wa.BeginRegistration(user)
	if err != nil {
		return nil, "", err
	}
	cid, err := crypto.RandomHex(16)
	if err != nil {
		return nil, "", err
	}
	s.ceremonies.Put(cid, *sess, rpID, origin)
	return creation, cid, nil
}

func (s *Service) FinishPasskeyRegistration(ctx context.Context, ceremonyID, deviceName string, r *http.Request, member *model.Member) (model.PasskeyRecord, error) {
	entry, ok := s.ceremonies.Take(ceremonyID)
	if !ok {
		return model.PasskeyRecord{}, errors.New("passkey registration session expired")
	}
	wa, err := s.buildWebAuthn(entry.rpID, entry.origin)
	if err != nil {
		return model.PasskeyRecord{}, err
	}
	user, err := s.loadRegistrationUser(ctx, member)
	if err != nil {
		return model.PasskeyRecord{}, err
	}
	cred, err := wa.FinishRegistration(user, entry.data, r)
	if err != nil {
		return model.PasskeyRecord{}, err
	}
	raw, err := json.Marshal(cred)
	if err != nil {
		return model.PasskeyRecord{}, err
	}
	name := strings.TrimSpace(deviceName)
	if name == "" {
		name = "Passkey (" + time.Now().Format("Jan 2") + ")"
	}
	var memberID *int64
	if member != nil {
		id := member.ID
		memberID = &id
	}
	return s.db.CreatePasskey(ctx, memberID, cred.ID, raw, name)
}

func (s *Service) BeginPasskeyLogin(ctx context.Context, r *http.Request, ownerOnly bool) (*protocol.CredentialAssertion, string, error) {
	rpID, origin, err := s.resolveRPForRequest(r)
	if err != nil {
		return nil, "", err
	}
	wa, err := s.buildWebAuthn(rpID, origin)
	if err != nil {
		return nil, "", err
	}
	user, _, err := s.loadLoginUser(ctx, ownerOnly)
	if err != nil {
		return nil, "", err
	}
	if len(user.creds) == 0 {
		return nil, "", errors.New("no passkeys registered")
	}
	assertion, sess, err := wa.BeginLogin(user)
	if err != nil {
		return nil, "", err
	}
	cid, err := crypto.RandomHex(16)
	if err != nil {
		return nil, "", err
	}
	s.ceremonies.Put(cid, *sess, rpID, origin)
	return assertion, cid, nil
}

func (s *Service) FinishPasskeyLogin(ctx context.Context, ceremonyID string, r *http.Request, ownerOnly bool) (*LoginResult, error) {
	entry, ok := s.ceremonies.Take(ceremonyID)
	if !ok {
		return nil, errors.New("passkey login session expired")
	}
	wa, err := s.buildWebAuthn(entry.rpID, entry.origin)
	if err != nil {
		return nil, err
	}
	parsedResponse, err := protocol.ParseCredentialRequestResponse(r)
	if err != nil {
		return nil, err
	}
	rec, err := s.db.GetPasskeyByCredID(ctx, parsedResponse.RawID)
	if err != nil {
		return nil, errors.New("passkey not recognized")
	}

	var (
		member      *model.Member
		owner       *model.Owner
		matchedUser *waUser
	)
	if rec.MemberID != nil {
		if ownerOnly {
			return nil, errors.New("owner passkey required")
		}
		m, err := s.db.GetMemberByID(ctx, *rec.MemberID)
		if err != nil || !m.Active {
			return nil, errors.New("member account is disabled")
		}
		member = m
		matchedUser, err = s.loadRegistrationUser(ctx, member)
		if err != nil {
			return nil, err
		}
	} else {
		owner, err = s.db.GetOwner(ctx)
		if err != nil {
			return nil, err
		}
		matchedUser, err = s.loadRegistrationUser(ctx, nil)
		if err != nil {
			return nil, err
		}
	}

	allowedInSession := false
	for _, cid := range entry.data.AllowedCredentialIDs {
		if bytes.Equal(cid, parsedResponse.RawID) {
			allowedInSession = true
			break
		}
	}
	if !allowedInSession {
		return nil, errors.New("passkey not allowed for this session")
	}

	sess := entry.data
	sess.UserID = matchedUser.WebAuthnID()
	sess.AllowedCredentialIDs = [][]byte{parsedResponse.RawID}
	cred, err := wa.ValidateLogin(matchedUser, sess, parsedResponse)
	if err != nil {
		return nil, err
	}
	if raw, err := json.Marshal(cred); err == nil {
		_ = s.db.UpdatePasskeyCredential(ctx, cred.ID, raw)
	}
	if member != nil {
		return &LoginResult{Member: member}, nil
	}
	return &LoginResult{Owner: owner}, nil
}
