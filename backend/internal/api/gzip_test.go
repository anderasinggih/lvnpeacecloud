package api

import (
	"compress/gzip"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestGzipMiddlewareCompressesJSON(t *testing.T) {
	s := &Server{}
	payload := `{"files":[` + strings.Repeat(`{"id":"abc123","name":"IMG_0001.JPG","size":123456},`, 100) + `{}]}`
	h := s.gzipMiddleware(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(payload))
	}))

	req := httptest.NewRequest(http.MethodGet, "/api/files?section=photos", nil)
	req.Header.Set("Accept-Encoding", "gzip")
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)

	if got := rec.Header().Get("Content-Encoding"); got != "gzip" {
		t.Fatalf("expected Content-Encoding gzip, got %q", got)
	}
	if rec.Body.Len() >= len(payload)/2 {
		t.Fatalf("expected strong compression, raw=%d compressed=%d", len(payload), rec.Body.Len())
	}
	gr, err := gzip.NewReader(rec.Body)
	if err != nil {
		t.Fatalf("gzip reader failed: %v", err)
	}
	defer gr.Close()
	decoded, err := io.ReadAll(gr)
	if err != nil {
		t.Fatalf("read decompressed body failed: %v", err)
	}
	if string(decoded) != payload {
		t.Fatalf("decompressed payload mismatch")
	}
}

func TestGzipMiddlewareSkipsMediaAndSSE(t *testing.T) {
	s := &Server{}
	paths := []string{
		"/api/events",
		"/api/files/abc/thumbnail",
		"/api/files/abc/stream",
		"/api/files/abc/download",
		"/webdav/photo.jpg",
	}
	for _, p := range paths {
		h := s.gzipMiddleware(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			w.Header().Set("Content-Type", "application/json")
			_, _ = w.Write([]byte(`{"ok":true}`))
		}))
		req := httptest.NewRequest(http.MethodGet, p, nil)
		req.Header.Set("Accept-Encoding", "gzip")
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, req)
		if got := rec.Header().Get("Content-Encoding"); got != "" {
			t.Fatalf("expected %s to bypass gzip, got Content-Encoding=%q", p, got)
		}
	}
}
