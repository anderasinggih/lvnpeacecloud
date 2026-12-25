package db

import (
	"math"
	"testing"
)

func TestFaceClusteringMath(t *testing.T) {
	a := []float64{0, 0, 0}
	b := []float64{0.3, 0.4, 0}
	if got := euclideanDistance(a, b); math.Abs(got-0.5) > 1e-9 {
		t.Fatalf("euclideanDistance = %v, want 0.5", got)
	}

	c := blendCentroid([]float64{1, 2}, 1, []float64{3, 4})
	if math.Abs(c[0]-2) > 1e-9 || math.Abs(c[1]-3) > 1e-9 {
		t.Fatalf("blendCentroid = %v, want [2 3]", c)
	}

	norm := normalizeVec([]float64{3, 4})
	if math.Abs(norm[0]-0.6) > 1e-9 || math.Abs(norm[1]-0.8) > 1e-9 {
		t.Fatalf("normalizeVec = %v, want [0.6 0.8]", norm)
	}

	raw, err := encodeClusterVectors([]float64{0.1, 0.2}, [][]float64{{0.1, 0.2}, {0.5, 0.6}})
	if err != nil {
		t.Fatalf("encodeClusterVectors: %v", err)
	}
	mean, ex := decodeClusterVectors(raw)
	if len(mean) != 2 || len(ex) != 2 {
		t.Fatalf("decodeClusterVectors got mean=%v ex=%v", mean, ex)
	}

	legacyMean, legacyEx := decodeClusterVectors(`[0.25, 0.75]`)
	if len(legacyMean) != 2 || len(legacyEx) != 1 {
		t.Fatalf("legacy decode failed: mean=%v ex=%v", legacyMean, legacyEx)
	}
}
