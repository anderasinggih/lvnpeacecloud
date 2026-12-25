package api

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestShortcutFilenameAndMimeHelpers(t *testing.T) {
	if got := cleanShortcutFilename("../weird/IMG_1234.HEIC", "image/heic"); got != "IMG_1234.HEIC" {
		t.Fatalf("unexpected cleaned filename: %q", got)
	}
	if got := cleanShortcutFilename("vacation", "image/jpeg"); got != "vacation.jpg" {
		t.Fatalf("expected .jpg extension appended, got %q", got)
	}
	if got := cleanShortcutFilename("", "video/quicktime"); !strings.HasPrefix(got, "VID_") || !strings.HasSuffix(got, ".mov") {
		t.Fatalf("unexpected generated video name: %q", got)
	}
	if got := sniffMimeType("application/octet-stream", "clip.MOV", nil); got != "video/quicktime" {
		t.Fatalf("expected video/quicktime, got %q", got)
	}
}

func TestShortcutUploadRejectsMissingToken(t *testing.T) {
	s := &Server{authLimiter: newIPRateLimiter(10, 0)}
	req := httptest.NewRequest(http.MethodPost, "/api/shortcut/upload", strings.NewReader("hello"))
	rec := httptest.NewRecorder()
	s.handleShortcutUpload(rec, req)
	if rec.Code != http.StatusUnauthorized {
		t.Fatalf("expected 401 for missing token, got %d", rec.Code)
	}
}
