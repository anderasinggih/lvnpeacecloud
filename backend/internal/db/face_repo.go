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

const faceMatchThreshold = 0.52

type FaceDetectionInput struct {
	Box        model.FaceBox `json:"box"`
	Descriptor []float64     `json:"descriptor"`
}

type FileFaceBatchItem struct {
	FileID string               `json:"fileId"`
	Faces  []FaceDetectionInput `json:"faces"`
}

type storedCluster struct {
	id          int64
	centroid    []float64
	sampleCount int
	dirty       bool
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
		SELECT fc.id, fc.name, fc.cover_file_id, fc.face_box, ff.file_id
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
	seenFile := make(map[int64]map[string]struct{})

	for rows.Next() {
		var (
			id          int64
			name        string
			coverFileID string
			boxRaw      string
			fileID      string
		)
		if err := rows.Scan(&id, &name, &coverFileID, &boxRaw, &fileID); err != nil {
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

	summary.People = list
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
		var vec []float64
		if err := json.Unmarshal([]byte(centroidRaw), &vec); err == nil && len(vec) > 0 {
			clusters = append(clusters, &storedCluster{
				id:          id,
				centroid:    vec,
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
			validCount++
			boxStr := encodeFaceBox(face.Box)

			var best *storedCluster
			bestDist := faceMatchThreshold
			for _, c := range clusters {
				dist := euclideanDistance(c.centroid, face.Descriptor)
				if dist < bestDist {
					bestDist = dist
					best = c
				}
			}

			var clusterID int64
			if best != nil {
				best.centroid = blendCentroid(best.centroid, best.sampleCount, face.Descriptor)
				best.sampleCount++
				best.dirty = true
				clusterID = best.id
			} else {
				centBytes, err := json.Marshal(face.Descriptor)
				if err != nil {
					return 0, err
				}
				res, err := tx.ExecContext(ctx, `
					INSERT INTO face_clusters (account_id, name, cover_file_id, face_box, centroid, sample_count)
					VALUES (?, '', ?, ?, ?, 1)
				`, accountID, fid, boxStr, string(centBytes))
				if err != nil {
					return 0, err
				}
				newID, err := res.LastInsertId()
				if err != nil {
					return 0, err
				}
				clusterID = newID
				clusters = append(clusters, &storedCluster{
					id:          newID,
					centroid:    append([]float64(nil), face.Descriptor...),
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
		centBytes, err := json.Marshal(c.centroid)
		if err != nil {
			return 0, err
		}
		if _, err := tx.ExecContext(ctx, `
			UPDATE face_clusters SET centroid = ?, sample_count = ? WHERE id = ? AND account_id = ?
		`, string(centBytes), c.sampleCount, c.id, accountID); err != nil {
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

	if _, err := tx.ExecContext(ctx, `
		UPDATE file_faces SET cluster_id = ? WHERE account_id = ? AND cluster_id = ?
	`, targetID, accountID, sourceID); err != nil {
		return err
	}
	if _, err := tx.ExecContext(ctx, `
		DELETE FROM face_clusters WHERE account_id = ? AND id = ?
	`, accountID, sourceID); err != nil {
		return err
	}
	return tx.Commit()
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
