package semantic

import (
	"math"
	"sort"
)

func NormalizeVector(v []float64) []float64 {
	if len(v) == 0 {
		return nil
	}
	var sum float64
	for _, x := range v {
		sum += x * x
	}
	if sum <= 1e-12 {
		out := make([]float64, len(v))
		copy(out, v)
		return out
	}
	inv := 1.0 / math.Sqrt(sum)
	out := make([]float64, len(v))
	for i, x := range v {
		out[i] = x * inv
	}
	return out
}

func QuantizeInt8(vec []float64) ([]byte, float32) {
	norm := NormalizeVector(vec)
	if len(norm) == 0 {
		return nil, 1
	}
	var maxAbs float64
	for _, x := range norm {
		if a := math.Abs(x); a > maxAbs {
			maxAbs = a
		}
	}
	if maxAbs <= 1e-12 {
		return make([]byte, len(norm)), 1
	}
	scale := maxAbs / 127.0
	out := make([]byte, len(norm))
	for i, x := range norm {
		q := math.Round(x / scale)
		if q > 127 {
			q = 127
		} else if q < -127 {
			q = -127
		}
		out[i] = byte(int8(q))
	}
	return out, float32(scale)
}

func CosineInt8(queryNorm []float64, raw []byte, scale float32) float64 {
	if len(queryNorm) == 0 || len(queryNorm) != len(raw) {
		return 0
	}
	var dot float64
	for i, b := range raw {
		dot += queryNorm[i] * float64(int8(b))
	}
	return dot * float64(scale)
}

func FuseRRF(lexicalIDs, vectorIDs []string, k float64, limit int) []string {
	if k <= 0 {
		k = 60
	}
	scores := make(map[string]float64, len(lexicalIDs)+len(vectorIDs))
	for rank, id := range lexicalIDs {
		scores[id] += 1.0 / (k + float64(rank+1))
	}
	for rank, id := range vectorIDs {
		scores[id] += 0.9 / (k + float64(rank+1))
	}
	type pair struct {
		id    string
		score float64
	}
	all := make([]pair, 0, len(scores))
	for id, sc := range scores {
		all = append(all, pair{id: id, score: sc})
	}
	sort.SliceStable(all, func(i, j int) bool {
		if all[i].score != all[j].score {
			return all[i].score > all[j].score
		}
		return all[i].id < all[j].id
	})
	if limit > 0 && len(all) > limit {
		all = all[:limit]
	}
	out := make([]string, len(all))
	for i, p := range all {
		out[i] = p.id
	}
	return out
}
