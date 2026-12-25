package db

import (
	"context"
	"encoding/json"
	"fmt"
	"math"
	"sort"
	"strings"

	"lvnpeace/backend/internal/model"
)

const (
	faceAutoMatchThreshold   = 0.54
	faceSuggestMaxThreshold  = 0.65
	faceExemplarMinSpread    = 0.24
	faceMaxExemplarsPerGroup = 6
)

type FaceDetectionInput struct {
	Box        model.FaceBox `json:"box"`
	Descriptor []float64     `json:"descriptor"`
}

type FileFaceBatchItem struct {
	FileID string               `json:"fileId"`
	Faces  []FaceDetectionInput `json:"faces"`
}

type clusterVectorPayload struct {
	Mean      []float64   `json:"mean"`
	Exemplars [][]float64 `json:"exemplars,omitempty"`
}

type storedCluster struct {
	id          int64
	mean        []float64
	exemplars   [][]float64
	sampleCount int
	dirty       bool
}

func normalizeVec(v []float64) []float64 {
	if len(v) == 0 {
		return nil
	}
	var sumSq float64
	for _, x := range v {
		sumSq += x * x
	}
	if sumSq <= 1e-12 {
		out := make([]float64, len(v))
		copy(out, v)
		return out
	}
	inv := 1.0 / math.Sqrt(sumSq)
	out := make([]float64, len(v))
	for i, x := range v {
		out[i] = x * inv
	}
	return out
}

func euclideanDistance(a, b []float64) float64 {
	if len(a) == 0 || len(a) != len(b) {
		return math.MaxFloat64
	}
	var sum float64
	for i := range a {
		d := a[i] - b[i]
		sum += d * d
	}
	return math.Sqrt(sum)
}

func blendCentroid(prev []float64, prevCount int, next []float64) []float64 {
	if len(prev) == 0 || len(prev) != len(next) || prevCount <= 0 {
		out := make([]float64, len(next))
		copy(out, next)
		return out
	}
	total := float64(prevCount + 1)
	wPrev := float64(prevCount)
	out := make([]float64, len(prev))
	for i := range prev {
		out[i] = (prev[i]*wPrev + next[i]) / total
	}
	return out
}

func decodeClusterVectors(raw string) (mean []float64, exemplars [][]float64) {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return nil, nil
	}
	if strings.HasPrefix(trimmed, "{") {
		var p clusterVectorPayload
		if err := json.Unmarshal([]byte(trimmed), &p); err == nil && len(p.Mean) > 0 {
			if len(p.Exemplars) == 0 {
				p.Exemplars = [][]float64{p.Mean}
			}
			return p.Mean, p.Exemplars
		}
	}
	var legacy []float64
	if err := json.Unmarshal([]byte(trimmed), &legacy); err == nil && len(legacy) > 0 {
		return legacy, [][]float64{legacy}
	}
	return nil, nil
}

func encodeClusterVectors(mean []float64, exemplars [][]float64) (string, error) {
	if len(exemplars) == 0 && len(mean) > 0 {
		exemplars = [][]float64{mean}
	}
	b, err := json.Marshal(clusterVectorPayload{
		Mean:      mean,
		Exemplars: exemplars,
	})
	if err != nil {
		return "", err
	}
	return string(b), nil
}

func maybeAppendExemplar(exemplars [][]float64, vec []float64) [][]float64 {
	if len(vec) == 0 || len(exemplars) >= faceMaxExemplarsPerGroup {
		return exemplars
	}
	for _, ex := range exemplars {
		if euclideanDistance(ex, vec) < faceExemplarMinSpread {
			return exemplars
		}
	}
	cp := make([]float64, len(vec))
	copy(cp, vec)
	return append(exemplars, cp)
}

func distanceToCluster(vec []float64, c *storedCluster) float64 {
	best := euclideanDistance(vec, c.mean)
	for _, ex := range c.exemplars {
		if d := euclideanDistance(vec, ex); d < best {
			best = d
		}
	}
	return best
}

func distanceBetweenClusters(a, b *storedCluster) float64 {
	best := euclideanDistance(a.mean, b.mean)
	for _, ea := range a.exemplars {
		if d := euclideanDistance(ea, b.mean); d < best {
			best = d
		}
		for _, eb := range b.exemplars {
			if d := euclideanDistance(ea, eb); d < best {
				best = d
			}
		}
	}
	for _, eb := range b.exemplars {
		if d := euclideanDistance(a.mean, eb); d < best {
			best = d
		}
	}
	return best
}

func canonicalPair(a, b int64) (int64, int64) {
	if a < b {
		return a, b
	}
	return b, a
}

func encodeFaceBox(b model.FaceBox) string {
	raw, err := json.Marshal(b)
	if err != nil {
		return ""
	}
	return string(raw)
}

func decodeFaceBox(raw string) *model.FaceBox {
	if strings.TrimSpace(raw) == "" {
		return nil
	}
	var b model.FaceBox
	if err := json.Unmarshal([]byte(raw), &b); err != nil {
		return nil
	}
	return &b
}

func (d *DB) ListPeople(ctx context.Context, accountID int64, includeProtected bool) (model.PeopleSummary, error) {
	summary := model.PeopleSummary{
		People:         []model.PersonCluster{},
		Suggestions:    []model.PersonPairSuggestion{},
		ScannedFileIDs: []string{},
	}

	sRows, err := d.sql.QueryContext(ctx, `SELECT file_id FROM face_scan_state WHERE account_id = ?`, accountID)
	if err != nil {
		return summary, err
	}
	for sRows.Next() {
		var fid string
		if err := sRows.Scan(&fid); err == nil {
			summary.ScannedFileIDs = append(summary.ScannedFileIDs, fid)
		}
	}
	sRows.Close()

	var (
		ctePrefix string
		extra     string
		args      []any
	)
	if !includeProtected {
		ctePrefix = protectedSubtreeCTE
		extra = " AND ff.file_id NOT IN (SELECT id FROM hidden_protected)"
		args = append(args, accountID, accountID)
	}
	args = append(args, accountID)

	rows, err := d.sql.QueryContext(ctx, fmt.Sprintf(`
		%s
		SELECT fc.id, fc.name, fc.cover_file_id, fc.face_box, fc.centroid, fc.sample_count, ff.file_id
		FROM face_clusters fc
		INNER JOIN file_faces ff ON ff.cluster_id = fc.id AND ff.account_id = fc.account_id
		INNER JOIN files f ON f.account_id = ff.account_id AND f.id = ff.file_id AND f.trashed = 0 AND f.owned_by_me = 1
		WHERE fc.account_id = ?%s
		ORDER BY COALESCE(f.created_time, f.modified_time) DESC
	`, ctePrefix, extra), args...)
	if err != nil {
		return summary, err
	}
	defer rows.Close()

	byID := make(map[int64]*model.PersonCluster)
	vecByID := make(map[int64]*storedCluster)
	seenFile := make(map[int64]map[string]struct{})

	for rows.Next() {
		var (
			id          int64
			name        string
			coverFileID string
			boxRaw      string
			centroidRaw string
			sampleCount int
			fileID      string
		)
		if err := rows.Scan(&id, &name, &coverFileID, &boxRaw, &centroidRaw, &sampleCount, &fileID); err != nil {
			return summary, err
		}
		cluster, ok := byID[id]
		if !ok {
			cluster = &model.PersonCluster{
				ID:          id,
				Name:        name,
				CoverFileID: coverFileID,
				FaceBox:     decodeFaceBox(boxRaw),
				FileIDs:     []string{},
			}
			byID[id] = cluster
			seenFile[id] = make(map[string]struct{})
			mean, exemplars := decodeClusterVectors(centroidRaw)
			if len(mean) > 0 {
				vecByID[id] = &storedCluster{
					id:          id,
					mean:        mean,
					exemplars:   exemplars,
					sampleCount: sampleCount,
				}
			}
		}
		if _, dup := seenFile[id][fileID]; !dup {
			seenFile[id][fileID] = struct{}{}
			cluster.FileIDs = append(cluster.FileIDs, fileID)
			cluster.PhotoCount = len(cluster.FileIDs)
		}
	}
	if err := rows.Err(); err != nil {
		return summary, err
	}

	list := make([]model.PersonCluster, 0, len(byID))
	for _, c := range byID {
		if _, ok := seenFile[c.ID][c.CoverFileID]; !ok && len(c.FileIDs) > 0 {
			c.CoverFileID = c.FileIDs[0]
			c.FaceBox = nil
		}
		list = append(list, *c)
	}

	sort.Slice(list, func(i, j int) bool {
		iNamed := list[i].Name != ""
		jNamed := list[j].Name != ""
		if iNamed != jNamed {
			return iNamed
		}
		if list[i].PhotoCount != list[j].PhotoCount {
			return list[i].PhotoCount > list[j].PhotoCount
		}
		return list[i].ID < list[j].ID
	})

	dismissed := make(map[[2]int64]struct{})
	if dRows, err := d.sql.QueryContext(ctx, `
		SELECT cluster_a, cluster_b FROM face_dismissed_pairs WHERE account_id = ?
	`, accountID); err == nil {
		for dRows.Next() {
			var a, b int64
			if err := dRows.Scan(&a, &b); err == nil {
				ca, cb := canonicalPair(a, b)
				dismissed[[2]int64{ca, cb}] = struct{}{}
			}
		}
		dRows.Close()
	}

	suggestions := make([]model.PersonPairSuggestion, 0)
	for i := 0; i < len(list); i++ {
		va := vecByID[list[i].ID]
		if va == nil {
			continue
		}
		for j := i + 1; j < len(list); j++ {
			vb := vecByID[list[j].ID]
			if vb == nil {
				continue
			}
			ca, cb := canonicalPair(list[i].ID, list[j].ID)
			if _, skip := dismissed[[2]int64{ca, cb}]; skip {
				continue
			}
			dist := distanceBetweenClusters(va, vb)
			if dist < faceSuggestMaxThreshold {
				suggestions = append(suggestions, model.PersonPairSuggestion{
					ClusterA: list[i].ID,
					ClusterB: list[j].ID,
					Distance: math.Round(dist*1000) / 1000,
				})
			}
		}
	}
	sort.Slice(suggestions, func(i, j int) bool {
		return suggestions[i].Distance < suggestions[j].Distance
	})
	if len(suggestions) > 12 {
		suggestions = suggestions[:12]
	}

	summary.People = list
	summary.Suggestions = suggestions
	return summary, nil
}

func (d *DB) UpsertFaceBatch(ctx context.Context, accountID int64, items []FileFaceBatchItem) (int, error) {
	if len(items) == 0 {
		return 0, nil
	}

	tx, err := d.sql.BeginTx(ctx, nil)
	if err != nil {
		return 0, err
	}
	defer func() { _ = tx.Rollback() }()

	cRows, err := tx.QueryContext(ctx, `
		SELECT id, centroid, sample_count FROM face_clusters WHERE account_id = ?
	`, accountID)
	if err != nil {
		return 0, err
	}
	clusters := make([]*storedCluster, 0)
	for cRows.Next() {
		var (
			id          int64
			centroidRaw string
			sampleCount int
		)
		if err := cRows.Scan(&id, &centroidRaw, &sampleCount); err != nil {
			cRows.Close()
			return 0, err
		}
		mean, exemplars := decodeClusterVectors(centroidRaw)
		if len(mean) > 0 {
			clusters = append(clusters, &storedCluster{
				id:          id,
				mean:        mean,
				exemplars:   exemplars,
				sampleCount: sampleCount,
			})
		}
	}
	cRows.Close()

	facesStored := 0
	for _, item := range items {
		fid := strings.TrimSpace(item.FileID)
		if fid == "" {
			continue
		}
		if _, err := tx.ExecContext(ctx, `DELETE FROM file_faces WHERE account_id = ? AND file_id = ?`, accountID, fid); err != nil {
			return 0, err
		}

		validCount := 0
		for _, face := range item.Faces {
			if len(face.Descriptor) < 32 {
				continue
			}
			normDesc := normalizeVec(face.Descriptor)
			validCount++
			boxStr := encodeFaceBox(face.Box)

			var best *storedCluster
			bestDist := faceAutoMatchThreshold
			for _, c := range clusters {
				dist := distanceToCluster(normDesc, c)
				if dist < bestDist {
					bestDist = dist
					best = c
				}
			}

			var clusterID int64
			if best != nil {
				best.mean = normalizeVec(blendCentroid(best.mean, best.sampleCount, normDesc))
				best.exemplars = maybeAppendExemplar(best.exemplars, normDesc)
				best.sampleCount++
				best.dirty = true
				clusterID = best.id
			} else {
				encoded, err := encodeClusterVectors(normDesc, [][]float64{normDesc})
				if err != nil {
					return 0, err
				}
				res, err := tx.ExecContext(ctx, `
					INSERT INTO face_clusters (account_id, name, cover_file_id, face_box, centroid, sample_count)
					VALUES (?, '', ?, ?, ?, 1)
				`, accountID, fid, boxStr, encoded)
				if err != nil {
					return 0, err
				}
				newID, err := res.LastInsertId()
				if err != nil {
					return 0, err
				}
				clusterID = newID
				cp := append([]float64(nil), normDesc...)
				clusters = append(clusters, &storedCluster{
					id:          newID,
					mean:        cp,
					exemplars:   [][]float64{cp},
					sampleCount: 1,
				})
			}

			if _, err := tx.ExecContext(ctx, `
				INSERT INTO file_faces (account_id, file_id, cluster_id, face_box)
				VALUES (?, ?, ?, ?)
			`, accountID, fid, clusterID, boxStr); err != nil {
				return 0, err
			}
			facesStored++
		}

		if _, err := tx.ExecContext(ctx, `
			INSERT INTO face_scan_state (account_id, file_id, face_count)
			VALUES (?, ?, ?)
			ON DUPLICATE KEY UPDATE face_count = VALUES(face_count), scanned_at = CURRENT_TIMESTAMP
		`, accountID, fid, validCount); err != nil {
			return 0, err
		}
	}

	for _, c := range clusters {
		if !c.dirty {
			continue
		}
		encoded, err := encodeClusterVectors(c.mean, c.exemplars)
		if err != nil {
			return 0, err
		}
		if _, err := tx.ExecContext(ctx, `
			UPDATE face_clusters SET centroid = ?, sample_count = ? WHERE id = ? AND account_id = ?
		`, encoded, c.sampleCount, c.id, accountID); err != nil {
			return 0, err
		}
	}

	if err := tx.Commit(); err != nil {
		return 0, err
	}
	return facesStored, nil
}

func (d *DB) RenamePersonCluster(ctx context.Context, accountID, clusterID int64, name string) error {
	res, err := d.sql.ExecContext(ctx, `
		UPDATE face_clusters SET name = ? WHERE id = ? AND account_id = ?
	`, strings.TrimSpace(name), clusterID, accountID)
	if err != nil {
		return err
	}
	n, _ := res.RowsAffected()
	if n == 0 {
		return ErrNotFound
	}
	return nil
}

func (d *DB) MergePersonClusters(ctx context.Context, accountID, sourceID, targetID int64) error {
	if sourceID == targetID {
		return nil
	}
	tx, err := d.sql.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()

	var (
		srcName, srcCent string
		srcCount         int
		dstName, dstCent string
		dstCount         int
	)
	if err := tx.QueryRowContext(ctx, `
		SELECT name, centroid, sample_count FROM face_clusters WHERE account_id = ? AND id = ?
	`, accountID, sourceID).Scan(&srcName, &srcCent, &srcCount); err != nil {
		return err
	}
	if err := tx.QueryRowContext(ctx, `
		SELECT name, centroid, sample_count FROM face_clusters WHERE account_id = ? AND id = ?
	`, accountID, targetID).Scan(&dstName, &dstCent, &dstCount); err != nil {
		return err
	}

	srcMean, srcEx := decodeClusterVectors(srcCent)
	dstMean, dstEx := decodeClusterVectors(dstCent)
	mergedMean := dstMean
	if len(srcMean) > 0 && len(dstMean) == len(srcMean) {
		total := float64(max(1, srcCount+dstCount))
		mergedMean = make([]float64, len(dstMean))
		for i := range dstMean {
			mergedMean[i] = (dstMean[i]*float64(max(1, dstCount)) + srcMean[i]*float64(max(1, srcCount))) / total
		}
		mergedMean = normalizeVec(mergedMean)
	} else if len(mergedMean) == 0 {
		mergedMean = normalizeVec(srcMean)
	}
	mergedEx := append([][]float64(nil), dstEx...)
	for _, ex := range srcEx {
		mergedEx = maybeAppendExemplar(mergedEx, ex)
	}
	if len(srcMean) > 0 {
		mergedEx = maybeAppendExemplar(mergedEx, srcMean)
	}
	finalName := strings.TrimSpace(dstName)
	if finalName == "" {
		finalName = strings.TrimSpace(srcName)
	}
	encoded, err := encodeClusterVectors(mergedMean, mergedEx)
	if err != nil {
		return err
	}

	if _, err := tx.ExecContext(ctx, `
		UPDATE face_clusters SET name = ?, centroid = ?, sample_count = ? WHERE account_id = ? AND id = ?
	`, finalName, encoded, srcCount+dstCount, accountID, targetID); err != nil {
		return err
	}
	if _, err := tx.ExecContext(ctx, `
		UPDATE file_faces SET cluster_id = ? WHERE account_id = ? AND cluster_id = ?
	`, targetID, accountID, sourceID); err != nil {
		return err
	}
	if _, err := tx.ExecContext(ctx, `
		DELETE FROM face_dismissed_pairs WHERE account_id = ? AND (cluster_a = ? OR cluster_b = ?)
	`, accountID, sourceID, sourceID); err != nil {
		return err
	}
	if _, err := tx.ExecContext(ctx, `
		DELETE FROM face_clusters WHERE account_id = ? AND id = ?
	`, accountID, sourceID); err != nil {
		return err
	}
	return tx.Commit()
}

func (d *DB) DismissPersonPair(ctx context.Context, accountID, clusterA, clusterB int64) error {
	if clusterA == clusterB {
		return nil
	}
	ca, cb := canonicalPair(clusterA, clusterB)
	_, err := d.sql.ExecContext(ctx, `
		INSERT IGNORE INTO face_dismissed_pairs (account_id, cluster_a, cluster_b)
		VALUES (?, ?, ?)
	`, accountID, ca, cb)
	return err
}

func (d *DB) DeletePersonCluster(ctx context.Context, accountID, clusterID int64) error {
	_, err := d.sql.ExecContext(ctx, `
		DELETE FROM face_clusters WHERE account_id = ? AND id = ?
	`, accountID, clusterID)
	return err
}

func (d *DB) ResetFaceScan(ctx context.Context, accountID int64) error {
	tx, err := d.sql.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()
	if _, err := tx.ExecContext(ctx, `DELETE FROM face_dismissed_pairs WHERE account_id = ?`, accountID); err != nil {
		return err
	}
	if _, err := tx.ExecContext(ctx, `DELETE FROM file_faces WHERE account_id = ?`, accountID); err != nil {
		return err
	}
	if _, err := tx.ExecContext(ctx, `DELETE FROM face_clusters WHERE account_id = ?`, accountID); err != nil {
		return err
	}
	if _, err := tx.ExecContext(ctx, `DELETE FROM face_scan_state WHERE account_id = ?`, accountID); err != nil {
		return err
	}
	return tx.Commit()
}
