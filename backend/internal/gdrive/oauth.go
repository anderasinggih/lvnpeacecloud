package gdrive

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"sync"
	"time"

	"golang.org/x/oauth2"
	"golang.org/x/oauth2/google"
	"google.golang.org/api/drive/v3"
	"google.golang.org/api/option"
	"lvnpeace/backend/internal/config"
	"lvnpeace/backend/internal/crypto"
	"lvnpeace/backend/internal/db"
	"lvnpeace/backend/internal/model"
)

type OAuthManager struct {
	driveCfg *oauth2.Config
	loginCfg *oauth2.Config
	encKey   []byte
	db       *db.DB
	baseHTTP *http.Client
	clientMu sync.RWMutex
	clients  map[int64]*http.Client
}

type GoogleUserInfo struct {
	Email   string `json:"email"`
	Name    string `json:"name"`
	Picture string `json:"picture"`
}

func NewOAuthManager(cfg config.Config, database *db.DB) *OAuthManager {
	driveCfg := &oauth2.Config{
		ClientID:     cfg.GoogleClientID,
		ClientSecret: cfg.GoogleClientSecret,
		RedirectURL:  cfg.GoogleRedirectURL,
		Scopes: []string{
			drive.DriveScope,
			"https://www.googleapis.com/auth/userinfo.email",
			"https://www.googleapis.com/auth/userinfo.profile",
		},
		Endpoint: google.Endpoint,
	}
	loginCfg := &oauth2.Config{
		ClientID:     cfg.GoogleClientID,
		ClientSecret: cfg.GoogleClientSecret,
		RedirectURL:  cfg.GoogleRedirectURL,
		Scopes: []string{
			"https://www.googleapis.com/auth/userinfo.email",
			"https://www.googleapis.com/auth/userinfo.profile",
		},
		Endpoint: google.Endpoint,
	}
	tr := http.DefaultTransport.(*http.Transport).Clone()
	tr.MaxIdleConns = 64
	tr.MaxIdleConnsPerHost = 32
	tr.IdleConnTimeout = 90 * time.Second

	return &OAuthManager{
		driveCfg: driveCfg,
		loginCfg: loginCfg,
		encKey:   crypto.DeriveKey(cfg.TokenEncryptionKey),
		db:       database,
		baseHTTP: &http.Client{Transport: tr},
		clients:  make(map[int64]*http.Client),
	}
}

func (m *OAuthManager) Configured() bool {
	return m.driveCfg.ClientID != "" && m.driveCfg.ClientSecret != ""
}

func (m *OAuthManager) DriveConnectURL(state, redirectURL string) string {
	opts := []oauth2.AuthCodeOption{oauth2.AccessTypeOffline, oauth2.ApprovalForce}
	if redirectURL != "" {
		opts = append(opts, oauth2.SetAuthURLParam("redirect_uri", redirectURL))
	}
	return m.driveCfg.AuthCodeURL(state, opts...)
}

func (m *OAuthManager) OwnerLoginURL(state, redirectURL string) string {
	opts := []oauth2.AuthCodeOption{oauth2.SetAuthURLParam("prompt", "select_account")}
	if redirectURL != "" {
		opts = append(opts, oauth2.SetAuthURLParam("redirect_uri", redirectURL))
	}
	return m.loginCfg.AuthCodeURL(state, opts...)
}

func (m *OAuthManager) ExchangeCode(ctx context.Context, code string, isConnectDrive bool, redirectURL string) (*oauth2.Token, GoogleUserInfo, error) {
	if !m.Configured() {
		return nil, GoogleUserInfo{}, errors.New("GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET are not configured")
	}
	base := m.loginCfg
	if isConnectDrive {
		base = m.driveCfg
	}
	cfg := *base
	if redirectURL != "" {
		cfg.RedirectURL = redirectURL
	}
	tok, err := cfg.Exchange(ctx, code)
	if err != nil {
		return nil, GoogleUserInfo{}, fmt.Errorf("oauth exchange: %w", err)
	}
	info, err := fetchUserInfo(ctx, cfg.Client(ctx, tok))
	if err != nil {
		return nil, GoogleUserInfo{}, err
	}
	return tok, info, nil
}

func (m *OAuthManager) SaveAccountToken(ctx context.Context, info GoogleUserInfo, tok *oauth2.Token) (*model.Account, error) {
	raw, err := json.Marshal(tok)
	if err != nil {
		return nil, err
	}
	enc, err := crypto.Encrypt(m.encKey, raw)
	if err != nil {
		return nil, err
	}
	acc, err := m.db.UpsertAccount(ctx, "gdrive", info.Email, info.Name, info.Picture, enc)
	if err == nil && acc != nil {
		m.InvalidateAccount(acc.ID)
	}
	return acc, err
}

func (m *OAuthManager) InvalidateAccount(accountID int64) {
	m.clientMu.Lock()
	delete(m.clients, accountID)
	m.clientMu.Unlock()
}

func (m *OAuthManager) HTTPClientForAccount(ctx context.Context, accountID int64) (*http.Client, error) {
	m.clientMu.RLock()
	if cached, ok := m.clients[accountID]; ok {
		m.clientMu.RUnlock()
		return cached, nil
	}
	m.clientMu.RUnlock()

	acc, err := m.db.GetAccount(ctx, accountID)
	if err != nil {
		return nil, err
	}
	plain, err := crypto.Decrypt(m.encKey, acc.EncryptedToken)
	if err != nil {
		return nil, fmt.Errorf("decrypt account token: %w", err)
	}
	var tok oauth2.Token
	if err := json.Unmarshal(plain, &tok); err != nil {
		return nil, fmt.Errorf("unmarshal account token: %w", err)
	}

	bgCtx := context.WithValue(context.Background(), oauth2.HTTPClient, m.baseHTTP)
	baseTS := m.driveCfg.TokenSource(bgCtx, &tok)
	ts := &persistingTokenSource{
		accountID: accountID,
		last:      &tok,
		base:      baseTS,
		encKey:    m.encKey,
		db:        m.db,
	}
	client := oauth2.NewClient(bgCtx, ts)

	m.clientMu.Lock()
	m.clients[accountID] = client
	m.clientMu.Unlock()
	return client, nil
}

func (m *OAuthManager) DriveService(ctx context.Context, accountID int64) (*drive.Service, error) {
	client, err := m.HTTPClientForAccount(ctx, accountID)
	if err != nil {
		return nil, err
	}
	return drive.NewService(ctx, option.WithHTTPClient(client))
}

func fetchUserInfo(ctx context.Context, client *http.Client) (GoogleUserInfo, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, "https://www.googleapis.com/oauth2/v2/userinfo", nil)
	if err != nil {
		return GoogleUserInfo{}, err
	}
	resp, err := client.Do(req)
	if err != nil {
		return GoogleUserInfo{}, err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return GoogleUserInfo{}, fmt.Errorf("userinfo status %d", resp.StatusCode)
	}
	var info GoogleUserInfo
	if err := json.NewDecoder(resp.Body).Decode(&info); err != nil {
		return GoogleUserInfo{}, err
	}
	return info, nil
}

type persistingTokenSource struct {
	mu        sync.Mutex
	accountID int64
	last      *oauth2.Token
	base      oauth2.TokenSource
	encKey    []byte
	db        *db.DB
}

func (p *persistingTokenSource) Token() (*oauth2.Token, error) {
	p.mu.Lock()
	defer p.mu.Unlock()

	tok, err := p.base.Token()
	if err != nil {
		return nil, err
	}
	if p.last == nil || tok.AccessToken != p.last.AccessToken || tok.RefreshToken != p.last.RefreshToken {
		if tok.RefreshToken == "" && p.last != nil {
			tok.RefreshToken = p.last.RefreshToken
		}
		if raw, err := json.Marshal(tok); err == nil {
			if enc, err := crypto.Encrypt(p.encKey, raw); err == nil {
				_ = p.db.UpdateAccountToken(context.Background(), p.accountID, enc)
			}
		}
		p.last = tok
	}
	return tok, nil
}
