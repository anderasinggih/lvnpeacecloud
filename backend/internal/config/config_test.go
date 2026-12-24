package config

import "testing"

func validEnv() map[string]string {
	return map[string]string{
		"BASE_URL":             "http://localhost:8080",
		"FRONTEND_URL":         "http://localhost:5173",
		"WEBAUTHN_RP_ID":       "localhost",
		"WEBAUTHN_ORIGINS":     "http://localhost:5173",
		"DB_HOST":              "127.0.0.1",
		"DB_USER":              "root",
		"DB_NAME":              "lvnpeace_drive",
		"TOKEN_ENCRYPTION_KEY": "0123456789abcdef0123456789abcdef",
		"SESSION_SECRET":       "fedcba9876543210fedcba9876543210",
		"SYNC_MODE":            "poll",
	}
}

func TestParseValidPollMode(t *testing.T) {
	env := validEnv()
	cfg, err := Parse(func(k string) string { return env[k] })
	if err != nil {
		t.Fatalf("expected valid config, got error: %v", err)
	}
	if cfg.SyncMode != SyncModePoll {
		t.Fatalf("expected poll mode, got %s", cfg.SyncMode)
	}
}

func TestParseRejectsMissingSyncMode(t *testing.T) {
	env := validEnv()
	delete(env, "SYNC_MODE")
	if _, err := Parse(func(k string) string { return env[k] }); err == nil {
		t.Fatal("expected error when SYNC_MODE is missing (zero silent fallback)")
	}
}

func TestParseWebhookRequiresHTTPSAndSecret(t *testing.T) {
	env := validEnv()
	env["SYNC_MODE"] = "webhook"
	if _, err := Parse(func(k string) string { return env[k] }); err == nil {
		t.Fatal("expected error for webhook mode with http BASE_URL")
	}

	env["BASE_URL"] = "https://drive.lvnpeace.com"
	env["WEBHOOK_SECRET"] = "super-secret-webhook-token-123"
	cfg, err := Parse(func(k string) string { return env[k] })
	if err != nil {
		t.Fatalf("expected valid webhook config, got: %v", err)
	}
	if !cfg.CookieSecure {
		t.Fatal("expected CookieSecure=true when BASE_URL is https")
	}
}
