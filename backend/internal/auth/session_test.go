package auth

import (
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestVaultSessionLifecycle(t *testing.T) {
	mgr := NewSessionManager("0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef", false)

	w := httptest.NewRecorder()
	if err := mgr.SetOwnerSession(w, "owner@example.com"); err != nil {
		t.Fatalf("SetOwnerSession: %v", err)
	}
	ownerCookie := w.Result().Cookies()[0]

	req := httptest.NewRequest(http.MethodGet, "/", nil)
	req.AddCookie(ownerCookie)
	if mgr.VerifyVaultUnlock(req) {
		t.Fatal("expected vault to be locked before unlock")
	}

	w2 := httptest.NewRecorder()
	if err := mgr.SetVaultUnlock(w2, "owner@example.com"); err != nil {
		t.Fatalf("SetVaultUnlock: %v", err)
	}
	vaultCookie := w2.Result().Cookies()[0]

	req2 := httptest.NewRequest(http.MethodGet, "/", nil)
	req2.AddCookie(ownerCookie)
	req2.AddCookie(vaultCookie)
	if !mgr.VerifyVaultUnlock(req2) {
		t.Fatal("expected vault to be unlocked with matching owner & vault cookies")
	}

	reqNoOwner := httptest.NewRequest(http.MethodGet, "/", nil)
	reqNoOwner.AddCookie(vaultCookie)
	if mgr.VerifyVaultUnlock(reqNoOwner) {
		t.Fatal("expected vault check to fail without valid owner session")
	}

	wm := httptest.NewRecorder()
	if err := mgr.SetMemberSession(wm, 42); err != nil {
		t.Fatalf("SetMemberSession: %v", err)
	}
	var memberCookie *http.Cookie
	for _, c := range wm.Result().Cookies() {
		if c.Name == SessionCookieName {
			memberCookie = c
		}
	}
	if memberCookie == nil {
		t.Fatal("expected member session cookie")
	}

	reqM := httptest.NewRequest(http.MethodGet, "/", nil)
	reqM.AddCookie(memberCookie)
	reqM.AddCookie(vaultCookie)
	sp, ok := mgr.VerifySession(reqM)
	if !ok || sp.IsOwner || sp.MemberID != 42 {
		t.Fatalf("VerifySession member = (%+v, %v), want member 42", sp, ok)
	}
	if _, isOwner := mgr.VerifyOwnerSession(reqM); isOwner {
		t.Fatal("expected member cookie not to satisfy VerifyOwnerSession")
	}
	if mgr.VerifyVaultUnlock(reqM) {
		t.Fatal("expected member session to never unlock vault")
	}
}
