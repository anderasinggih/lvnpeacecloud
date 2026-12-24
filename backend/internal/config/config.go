package config

import (
	"errors"
	"fmt"
	"os"
	"strconv"
	"strings"

	"github.com/joho/godotenv"
)

const (
	SyncModePoll    = "poll"
	SyncModeWebhook = "webhook"
)

type Config struct {
	Port                string
	BaseURL             string
	FrontendURL         string
	ServeStaticDir      string
	WebAuthnRPID        string
	WebAuthnRPName      string
	WebAuthnOrigins     []string
	DBHost              string
	DBPort              string
	DBUser              string
	DBPass              string
	DBName              string
	DBMaxOpenConns      int
	DBMaxIdleConns      int
	ThumbCacheDir       string
	TokenEncryptionKey  string
	SessionSecret       string
	GoogleClientID      string
	GoogleClientSecret  string
	GoogleRedirectURL   string
	OwnerGoogleEmail    string
	SyncMode            string
	SyncIntervalSeconds int
	WebhookSecret       string
	CookieSecure        bool
}

// Load reads environment variables (with optional .env file) and enforces strict validation (zero silent fallbacks).
func Load() (Config, error) {
	_ = godotenv.Load(".env")
	_ = godotenv.Load("../.env")
	return Parse(os.Getenv)
}

func Parse(getenv func(string) string) (Config, error) {
	baseURL := strings.TrimRight(strings.TrimSpace(getenv("BASE_URL")), "/")
	frontendURL := strings.TrimRight(strings.TrimSpace(getenv("FRONTEND_URL")), "/")
	port := strings.TrimSpace(getenv("PORT"))
	if port == "" {
		port = "8080"
	}

	syncMode := strings.ToLower(strings.TrimSpace(getenv("SYNC_MODE")))
	if syncMode == "" {
		return Config{}, errors.New("SYNC_MODE is required (must be 'poll' or 'webhook')")
	}
	if syncMode != SyncModePoll && syncMode != SyncModeWebhook {
		return Config{}, fmt.Errorf("invalid SYNC_MODE %q: must be 'poll' or 'webhook'", syncMode)
	}

	originsRaw := strings.TrimSpace(getenv("WEBAUTHN_ORIGINS"))
	var origins []string
	for _, part := range strings.Split(originsRaw, ",") {
		if trimmed := strings.TrimRight(strings.TrimSpace(part), "/"); trimmed != "" {
			origins = append(origins, trimmed)
		}
	}

	cookieSecure := strings.HasPrefix(strings.ToLower(baseURL), "https://")
	if raw := strings.TrimSpace(getenv("COOKIE_SECURE")); raw != "" {
		cookieSecure = strings.EqualFold(raw, "true") || raw == "1"
	}

	cfg := Config{
		Port:                port,
		BaseURL:             baseURL,
		FrontendURL:         frontendURL,
		ServeStaticDir:      strings.TrimSpace(getenv("SERVE_STATIC_DIR")),
		WebAuthnRPID:        strings.TrimSpace(getenv("WEBAUTHN_RP_ID")),
		WebAuthnRPName:      defaultIfEmpty(getenv("WEBAUTHN_RP_NAME"), "LVN Drive"),
		WebAuthnOrigins:     origins,
		DBHost:              strings.TrimSpace(getenv("DB_HOST")),
		DBPort:              defaultIfEmpty(getenv("DB_PORT"), "3306"),
		DBUser:              strings.TrimSpace(getenv("DB_USER")),
		DBPass:              getenv("DB_PASS"),
		DBName:              strings.TrimSpace(getenv("DB_NAME")),
		DBMaxOpenConns:      parsePositiveInt(getenv("DB_MAX_OPEN_CONNS"), 10),
		DBMaxIdleConns:      parsePositiveInt(getenv("DB_MAX_IDLE_CONNS"), 5),
		ThumbCacheDir:       defaultIfEmpty(getenv("THUMB_CACHE_DIR"), "./data/thumbs"),
		TokenEncryptionKey:  strings.TrimSpace(getenv("TOKEN_ENCRYPTION_KEY")),
		SessionSecret:       strings.TrimSpace(getenv("SESSION_SECRET")),
		GoogleClientID:      strings.TrimSpace(getenv("GOOGLE_CLIENT_ID")),
		GoogleClientSecret:  strings.TrimSpace(getenv("GOOGLE_CLIENT_SECRET")),
		GoogleRedirectURL:   strings.TrimSpace(getenv("GOOGLE_REDIRECT_URL")),
		OwnerGoogleEmail:    strings.ToLower(strings.TrimSpace(getenv("OWNER_GOOGLE_EMAIL"))),
		SyncMode:            syncMode,
		SyncIntervalSeconds: parsePositiveInt(getenv("SYNC_INTERVAL_SECONDS"), 20),
		WebhookSecret:       strings.TrimSpace(getenv("WEBHOOK_SECRET")),
		CookieSecure:        cookieSecure,
	}

	if err := cfg.Validate(); err != nil {
		return Config{}, err
	}
	return cfg, nil
}

func (c Config) Validate() error {
	var errs []string
	req := func(val, name string) {
		if val == "" {
			errs = append(errs, name+" is required")
		}
	}

	req(c.BaseURL, "BASE_URL")
	req(c.FrontendURL, "FRONTEND_URL")
	req(c.DBHost, "DB_HOST")
	req(c.DBUser, "DB_USER")
	req(c.DBName, "DB_NAME")
	req(c.WebAuthnRPID, "WEBAUTHN_RP_ID")
	if len(c.WebAuthnOrigins) == 0 {
		errs = append(errs, "WEBAUTHN_ORIGINS is required")
	}
	if len(c.TokenEncryptionKey) < 32 {
		errs = append(errs, "TOKEN_ENCRYPTION_KEY must be at least 32 characters")
	}
	if len(c.SessionSecret) < 32 {
		errs = append(errs, "SESSION_SECRET must be at least 32 characters")
	}
	if c.SyncMode == SyncModeWebhook {
		if !strings.HasPrefix(strings.ToLower(c.BaseURL), "https://") {
			errs = append(errs, "SYNC_MODE=webhook requires BASE_URL to start with https://")
		}
		if len(c.WebhookSecret) < 16 {
			errs = append(errs, "SYNC_MODE=webhook requires WEBHOOK_SECRET (>= 16 characters)")
		}
	}

	if len(errs) > 0 {
		return errors.New("configuration error: " + strings.Join(errs, "; "))
	}
	return nil
}

func defaultIfEmpty(v, fallback string) string {
	if s := strings.TrimSpace(v); s != "" {
		return s
	}
	return fallback
}

func parsePositiveInt(v string, fallback int) int {
	s := strings.TrimSpace(v)
	if s == "" {
		return fallback
	}
	n, err := strconv.Atoi(s)
	if err != nil || n <= 0 {
		return fallback
	}
	return n
}
