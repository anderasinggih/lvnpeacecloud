package api

import (
	"net"
	"net/http"
	"strconv"
	"strings"
	"sync"
	"time"
)

const (
	maxJSONBodyBytes   = 1 << 20   // 1 MiB for JSON API payloads
	maxUploadChunkBody = 16 << 20  // 16 MiB safety cap per 4 MiB upload chunk
	maxWebDAVBodyBytes = 512 << 20 // 512 MiB cap for WebDAV Finder PUT uploads
)

// ipRateLimiter enforces a fixed-window attempt cap per client IP to block brute-force attacks.
type ipRateLimiter struct {
	mu      sync.Mutex
	buckets map[string]*rateBucket
	limit   int
	window  time.Duration
}

type rateBucket struct {
	count   int
	resetAt time.Time
}

func newIPRateLimiter(limit int, window time.Duration) *ipRateLimiter {
	return &ipRateLimiter{
		buckets: make(map[string]*rateBucket),
		limit:   limit,
		window:  window,
	}
}

func (l *ipRateLimiter) allow(ip string) (bool, time.Duration) {
	now := time.Now()
	l.mu.Lock()
	defer l.mu.Unlock()

	// Opportunistic cleanup so memory stays bounded over long uptimes
	if len(l.buckets) > 512 {
		for k, b := range l.buckets {
			if now.After(b.resetAt) {
				delete(l.buckets, k)
			}
		}
	}

	b, ok := l.buckets[ip]
	if !ok || now.After(b.resetAt) {
		l.buckets[ip] = &rateBucket{count: 1, resetAt: now.Add(l.window)}
		return true, 0
	}
	if b.count >= l.limit {
		return false, time.Until(b.resetAt)
	}
	b.count++
	return true, 0
}

func clientIP(r *http.Request) string {
	// Respect reverse proxy header only if present (e.g. Cloudflare / cPanel nginx), taking first hop
	if xff := strings.TrimSpace(r.Header.Get("X-Forwarded-For")); xff != "" {
		if idx := strings.IndexByte(xff, ','); idx > 0 {
			xff = strings.TrimSpace(xff[:idx])
		}
		if xff != "" {
			return xff
		}
	}
	if host, _, err := net.SplitHostPort(strings.TrimSpace(r.RemoteAddr)); err == nil && host != "" {
		return host
	}
	return r.RemoteAddr
}

func (s *Server) withRateLimit(limiter *ipRateLimiter, next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		ok, retryAfter := limiter.allow(clientIP(r))
		if !ok {
			secs := int(retryAfter.Seconds()) + 1
			w.Header().Set("Retry-After", strconv.Itoa(secs))
			writeError(w, http.StatusTooManyRequests, "too many attempts, please try again shortly")
			return
		}
		next(w, r)
	}
}

func (s *Server) securityMiddleware(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		// Baseline browser hardening headers (SAMEORIGIN protects against external clickjacking while allowing our own PDF preview iframe)
		w.Header().Set("X-Content-Type-Options", "nosniff")
		w.Header().Set("X-Frame-Options", "SAMEORIGIN")
		w.Header().Set("Referrer-Policy", "no-referrer")
		w.Header().Set("Permissions-Policy", "camera=(), microphone=(), geolocation=()")
		if s.cfg.CookieSecure {
			w.Header().Set("Strict-Transport-Security", "max-age=31536000; includeSubDomains")
		}

		// Prevent caching on sensitive auth & vault endpoints
		if strings.HasPrefix(r.URL.Path, "/auth/") ||
			strings.HasPrefix(r.URL.Path, "/api/auth/") ||
			strings.HasPrefix(r.URL.Path, "/api/vault/") {
			w.Header().Set("Cache-Control", "no-store")
		}

		// CSRF origin / Sec-Fetch-Site verification on state-changing requests (except external webhook & Basic-Auth WebDAV)
		isWebDAV := r.URL.Path == "/webdav" || strings.HasPrefix(r.URL.Path, "/webdav/")
		if isMutatingMethod(r.Method) && r.URL.Path != "/api/webhook/gdrive" && !isWebDAV {
			fetchSite := strings.ToLower(strings.TrimSpace(r.Header.Get("Sec-Fetch-Site")))
			if fetchSite != "" && fetchSite != "same-origin" && fetchSite != "same-site" && fetchSite != "none" {
				writeError(w, http.StatusForbidden, "cross-site request blocked")
				return
			}
			if origin := strings.TrimSpace(r.Header.Get("Origin")); origin != "" {
				allowed := origin == s.cfg.FrontendURL ||
					origin == s.cfg.BaseURL ||
					fetchSite == "same-origin" ||
					(r.Host != "" && (origin == "http://"+r.Host || origin == "https://"+r.Host))
				if !allowed {
					writeError(w, http.StatusForbidden, "cross-origin request blocked")
					return
				}
			}
		}

		// Enforce strict request body cap to prevent memory exhaustion DoS
		if r.Body != nil {
			limit := int64(maxJSONBodyBytes)
			if strings.HasPrefix(r.URL.Path, "/api/uploads/") {
				limit = int64(maxUploadChunkBody)
			} else if isWebDAV {
				limit = int64(maxWebDAVBodyBytes)
			}
			r.Body = http.MaxBytesReader(w, r.Body, limit)
		}

		next.ServeHTTP(w, r)
	})
}

func isMutatingMethod(m string) bool {
	return m == http.MethodPost || m == http.MethodPut || m == http.MethodPatch || m == http.MethodDelete
}

// isUnsafeInlineMime returns true for active document types that could execute scripts if rendered inline on our origin.
func isUnsafeInlineMime(mimeType string) bool {
	m := strings.ToLower(strings.TrimSpace(mimeType))
	if idx := strings.IndexByte(m, ';'); idx >= 0 {
		m = strings.TrimSpace(m[:idx])
	}
	return m == "text/html" || m == "application/xhtml+xml" || m == "image/svg+xml" || m == "text/javascript" || m == "application/javascript"
}
