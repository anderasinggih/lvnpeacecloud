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
}
