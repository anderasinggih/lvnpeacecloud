package semantic

import (
	"math"
	"testing"
	"time"
)

func TestParseQueryIntent(t *testing.T) {
	now := time.Date(2026, 12, 25, 10, 0, 0, 0, time.UTC)

	q1 := ParseQueryIntent("foto liburan jogja agustus 2024", now)
	if q1.FileType != "image" {
		t.Fatalf("expected image type, got %q", q1.FileType)
	}
	if q1.DateFrom == nil || q1.DateFrom.Year() != 2024 || q1.DateFrom.Month() != time.August {
		t.Fatalf("expected Aug 2024 range, got %v", q1.DateFrom)
	}
	if len(q1.Keywords) != 2 || q1.Keywords[0] != "liburan" || q1.Keywords[1] != "jogja" {
		t.Fatalf("expected [liburan jogja], got %v", q1.Keywords)
	}

	q2 := ParseQueryIntent("video bulan lalu", now)
	if q2.FileType != "video" {
		t.Fatalf("expected video type, got %q", q2.FileType)
	}
	if q2.DateFrom == nil || q2.DateFrom.Year() != 2026 || q2.DateFrom.Month() != time.November {
		t.Fatalf("expected Nov 2026, got %v", q2.DateFrom)
	}
	if len(q2.Keywords) != 0 {
		t.Fatalf("expected no leftover keywords, got %v", q2.Keywords)
	}

	q3 := ParseQueryIntent("IMG_20240416", now)
	if len(q3.Keywords) != 1 || q3.Keywords[0] != "img_20240416" {
		t.Fatalf("expected literal filename keyword, got %v", q3.Keywords)
	}
}

func TestQuantizeAndCosine(t *testing.T) {
	a := []float64{0.8, 0.2, -0.5, 0.1, 0.9, -0.3}
	b := []float64{0.78, 0.22, -0.48, 0.12, 0.88, -0.29}
	c := []float64{-0.8, -0.2, 0.5, -0.1, -0.9, 0.3}

	qa, sa := QuantizeInt8(a)
	qb, sb := QuantizeInt8(b)
	qc, sc := QuantizeInt8(c)

	na := NormalizeVector(a)
	simSelf := CosineInt8(na, qa, sa)
	simNear := CosineInt8(na, qb, sb)
	simOpp := CosineInt8(na, qc, sc)

	if math.Abs(simSelf-1.0) > 0.02 {
		t.Fatalf("expected self cosine ~1.0, got %f", simSelf)
	}
	if simNear < 0.97 {
		t.Fatalf("expected near cosine >0.97, got %f", simNear)
	}
	if simOpp > -0.97 {
		t.Fatalf("expected opposite cosine <-0.97, got %f", simOpp)
	}
}

func TestFuseRRF(t *testing.T) {
	fused := FuseRRF([]string{"a", "b", "c"}, []string{"b", "d", "a"}, 60, 4)
	if len(fused) != 4 || (fused[0] != "a" && fused[0] != "b") {
		t.Fatalf("unexpected RRF ranking: %v", fused)
	}
}

func TestParseAPIErrorRateLimit(t *testing.T) {
	raw := []byte(`{"error":{"code":429,"message":"Quota exceeded. Please retry in 53.26736249s.","status":"RESOURCE_EXHAUSTED","details":[{"retryDelay":"53s"}]}}`)
	err := parseAPIError(429, raw, "")
	if err.DailyQuota {
		t.Fatalf("expected per-minute quota, not daily")
	}
	if err.RetryAfter < 53*time.Second || err.RetryAfter > 54*time.Second {
		t.Fatalf("expected ~53s retry delay, got %v", err.RetryAfter)
	}
	if len(err.Message) > 100 || err.Message[0] == '{' {
		t.Fatalf("expected concise human message, got %q", err.Message)
	}

	dailyRaw := []byte(`{"error":{"code":429,"message":"EmbedContentRequestsPerDayPerUser exceeded"}}`)
	dailyErr := parseAPIError(429, dailyRaw, "")
	if !dailyErr.DailyQuota {
		t.Fatalf("expected daily quota flag")
	}
}
