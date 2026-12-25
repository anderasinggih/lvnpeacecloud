package api

import (
	"net/http"
	"net/http/httptest"
	"testing"

	"lvnpeace/backend/internal/auth"
)

func TestParseDeviceLabel(t *testing.T) {
	uaIOS := "Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/19.0 Mobile/15E148 Safari/604.1"
	if got := parseDeviceLabel(uaIOS); got != "iPhone · Safari" {
		t.Fatalf("expected iPhone · Safari, got %q", got)
	}
	uaMac := "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
	if got := parseDeviceLabel(uaMac); got != "Mac · Chrome" {
		t.Fatalf("expected Mac · Chrome, got %q", got)
	}
}

func TestSessionCookieWithSIDRoundTrip(t *testing.T) {
	sm := auth.NewSessionManager("test-secret-key-12345", false)
	rec := httptest.NewRecorder()
	if err := sm.SetOwnerSessionWithID(rec, "owner@example.com", "abc123sid"); err != nil {
		t.Fatalf("SetOwnerSessionWithID failed: %v", err)
	}
	req := httptest.NewRequest(http.MethodGet, "/", nil)
	for _, c := range rec.Result().Cookies() {
		req.AddCookie(c)
	}
	sp, ok := sm.VerifySession(req)
	if !ok || !sp.IsOwner || sp.OwnerEmail != "owner@example.com" || sp.SessionID != "abc123sid" {
		t.Fatalf("unexpected session principal: %+v (ok=%v)", sp, ok)
	}
	email, ok2 := sm.VerifyOwnerSession(req)
	if !ok2 || email != "owner@example.com" {
		t.Fatalf("VerifyOwnerSession mismatch: %q (ok=%v)", email, ok2)
	}
}
