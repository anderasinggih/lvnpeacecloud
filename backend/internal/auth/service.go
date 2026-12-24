package auth

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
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
	wa         *webauthn.WebAuthn
	sessions   *SessionManager
	ceremonies *ceremonyStore
	ownerEmail string
}

type waUser struct {
	owner *model.Owner
	creds []webauthn.Credential
}

func (u *waUser) WebAuthnID() []byte                         { return u.owner.UserHandle }
func (u *waUser) WebAuthnName() string                       { return u.owner.OwnerEmail }
func (u *waUser) WebAuthnDisplayName() string                { return u.owner.DisplayName }
func (u *waUser) WebAuthnCredentials() []webauthn.Credential { return u.creds }

func NewService(cfg config.Config, database *db.DB) (*Service, error) {
	wa, err := webauthn.New(&webauthn.Config{
		RPDisplayName: cfg.WebAuthnRPName,
		RPID:          cfg.WebAuthnRPID,
		RPOrigins:     cfg.WebAuthnOrigins,
		AuthenticatorSelection: protocol.AuthenticatorSelection{
			AuthenticatorAttachment: protocol.Platform,
			ResidentKey:             protocol.ResidentKeyRequirementPreferred,
			UserVerification:        protocol.VerificationRequired,
		},
		Timeouts: webauthn.TimeoutsConfig{
			Login:        webauthn.TimeoutConfig{Enforce: true, Timeout: CeremonyTTL},
			Registration: webauthn.TimeoutConfig{Enforce: true, Timeout: CeremonyTTL},
		},
	})
	if err != nil {
		return nil, fmt.Errorf("init webauthn: %w", err)
	}

	return &Service{
		db:         database,
		wa:         wa,
		sessions:   NewSessionManager(cfg.SessionSecret, cfg.CookieSecure),
		ceremonies: newCeremonyStore(),
		ownerEmail: cfg.OwnerGoogleEmail,
	}, nil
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

func (s *Service) loadWAUser(ctx context.Context) (*waUser, error) {
	owner, err := s.db.GetOwner(ctx)
	if err != nil {
		return nil, err
	}
	records, err := s.db.ListPasskeys(ctx)
	if err != nil {
		return nil, err
	}
	creds := make([]webauthn.Credential, 0, len(records))
	for _, rec := range records {
		var c webauthn.Credential
		if err := json.Unmarshal(rec.CredentialJSON, &c); err != nil {
			continue
		}
		creds = append(creds, c)
	}
	return &waUser{owner: owner, creds: creds}, nil
}

func (s *Service) BeginPasskeyRegistration(ctx context.Context) (*protocol.CredentialCreation, string, error) {
	user, err := s.loadWAUser(ctx)
	if err != nil {
		return nil, "", err
	}
	creation, sess, err := s.wa.BeginRegistration(user)
	if err != nil {
		return nil, "", err
	}
	cid, err := crypto.RandomHex(16)
	if err != nil {
		return nil, "", err
	}
	s.ceremonies.Put(cid, *sess)
	return creation, cid, nil
}

func (s *Service) FinishPasskeyRegistration(ctx context.Context, ceremonyID, deviceName string, r *http.Request) (model.PasskeyRecord, error) {
	sess, ok := s.ceremonies.Take(ceremonyID)
	if !ok {
		return model.PasskeyRecord{}, errors.New("passkey registration session expired")
	}
	user, err := s.loadWAUser(ctx)
	if err != nil {
		return model.PasskeyRecord{}, err
	}
	cred, err := s.wa.FinishRegistration(user, sess, r)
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
	return s.db.CreatePasskey(ctx, cred.ID, raw, name)
}

func (s *Service) BeginPasskeyLogin(ctx context.Context) (*protocol.CredentialAssertion, string, error) {
	user, err := s.loadWAUser(ctx)
	if err != nil {
		return nil, "", err
	}
	if len(user.creds) == 0 {
		return nil, "", errors.New("no passkeys registered")
	}
	assertion, sess, err := s.wa.BeginLogin(user)
	if err != nil {
		return nil, "", err
	}
	cid, err := crypto.RandomHex(16)
	if err != nil {
		return nil, "", err
	}
	s.ceremonies.Put(cid, *sess)
	return assertion, cid, nil
}

func (s *Service) FinishPasskeyLogin(ctx context.Context, ceremonyID string, r *http.Request) (*model.Owner, error) {
	sess, ok := s.ceremonies.Take(ceremonyID)
	if !ok {
		return nil, errors.New("passkey login session expired")
	}
	user, err := s.loadWAUser(ctx)
	if err != nil {
		return nil, err
	}
	cred, err := s.wa.FinishLogin(user, sess, r)
	if err != nil {
		return nil, err
	}
	if raw, err := json.Marshal(cred); err == nil {
		_ = s.db.UpdatePasskeyCredential(ctx, cred.ID, raw)
	}
	return user.owner, nil
}
