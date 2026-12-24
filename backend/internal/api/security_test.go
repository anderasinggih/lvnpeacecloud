package api

import (
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"lvnpeace/backend/internal/config"
)

func TestIPRateLimiter(t *testing.T) {
	lim := newIPRateLimiter(3, time.Minute)
	for i := 0; i < 3; i++ {
		if ok, _ := lim.allow("1.2.3.4"); !ok {
			t.Fatalf("attempt %d should be allowed", i+1)
		}
	}
	if ok, retry := lim.allow("1.2.3.4"); ok || retry <= 0 {
		t.Fatalf("4th attempt should be blocked with positive retryAfter, got ok=%v retry=%v", ok, retry)
	}
	// Separate IP remains unaffected
	if ok, _ := lim.allow("5.6.7.8"); !ok {
		t.Fatal("different IP should be allowed")
	}
}

func TestSecurityMiddlewareCSRFAndHeaders(t *testing.T) {
	s := &Server{
		cfg: config.Config{
			BaseURL:      "https://drive.example.com",
			FrontendURL:  "https://drive.example.com",
			CookieSecure: true,
		},
	}
	h := s.securityMiddleware(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusOK)
	}))

	// Evil cross-origin POST must be blocked with 403
	req := httptest.NewRequest(http.MethodPost, "/api/folders", nil)
	req.Header.Set("Origin", "https://evil.attacker.test")
	w := httptest.NewRecorder()
	h.ServeHTTP(w, req)
	if w.Code != http.StatusForbidden {
		t.Fatalf("expected 403 for cross-origin POST, got %d", w.Code)
	}

	// Valid same-origin POST must succeed and include security headers
	req2 := httptest.NewRequest(http.MethodPost, "/api/folders", nil)
	req2.Header.Set("Origin", "https://drive.example.com")
	req2.Header.Set("Sec-Fetch-Site", "same-origin")
	w2 := httptest.NewRecorder()
	h.ServeHTTP(w2, req2)
	if w2.Code != http.StatusOK {
		t.Fatalf("expected 200 for valid same-origin POST, got %d", w2.Code)
	}
	if w2.Header().Get("X-Content-Type-Options") != "nosniff" {
		t.Fatal("missing X-Content-Type-Options header")
	}
	if w2.Header().Get("X-Frame-Options") != "SAMEORIGIN" {
		t.Fatal("missing X-Frame-Options header")
	}
	if w2.Header().Get("Strict-Transport-Security") == "" {
		t.Fatal("missing HSTS header when CookieSecure=true")
	}
}

func TestIsUnsafeInlineMime(t *testing.T) {
	if !isUnsafeInlineMime("text/html; charset=utf-8") {
		t.Fatal("text/html must be flagged unsafe for inline execution")
	}
	if !isUnsafeInlineMime("image/svg+xml") {
		t.Fatal("image/svg+xml must be flagged unsafe for inline execution")
	}
	if isUnsafeInlineMime("image/jpeg") || isUnsafeInlineMime("application/pdf") {
		t.Fatal("jpeg and pdf should remain safe for inline display")
	}
}
