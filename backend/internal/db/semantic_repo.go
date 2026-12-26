package db

import (
	"context"
	"database/sql"
	"fmt"
	"strings"
	"time"

	"lvnpeace/backend/internal/model"
)

type SmartSearchParams struct {
	AccountID        int64
	Keywords         []string
	FileType         string
	StarredOnly      bool
	ScreenshotOnly   bool
	DateFrom         *time.Time
	DateTo           *time.Time
	Limit            int
	IncludeProtected bool
	ScopeRootID      string
}

type SemanticVectorRow struct {
	FileID     string
	Embedding  []byte
	EmbedDim   int
	EmbedScale float32
}

type SemanticCandidate struct {
	File        model.FileRecord
	TagNames    string
	PersonNames string
	OCRSnippet  string
	SourceHash  string
	VisualDone  bool
}

type SemanticIndexStats struct {
	TotalFiles    int `json:"totalFiles"`
	IndexedFiles  int `json:"indexedFiles"`
	VisualIndexed int `json:"visualIndexed"`
}

func (d *DB) SmartSearchFiles(ctx context.Context, p SmartSearchParams) ([]model.FileRecord, error) {
	if p.Limit <= 0 || p.Limit > 200 {
		p.Limit = 80
	}

	var (
		cteParts []string
		args     []any
	)
	if !p.IncludeProtected {
		cteParts = append(cteParts, `hidden_protected AS (
			SELECT folder_id AS id, 0 AS depth FROM protected_folders WHERE account_id = ?
			UNION ALL
			SELECT f.id, h.depth + 1 FROM files f INNER JOIN hidden_protected h ON f.parent_id = h.id WHERE f.account_id = ? AND h.depth < 32
		)`)
		args = append(args, p.AccountID, p.AccountID)
	}
	if p.ScopeRootID != "" {
		cteParts = append(cteParts, `scoped_tree AS (
			SELECT id, 0 AS depth FROM files WHERE account_id = ? AND id = ?
			UNION ALL
			SELECT f.id, s.depth + 1 FROM files f INNER JOIN scoped_tree s ON f.parent_id = s.id WHERE f.account_id = ? AND s.depth < 32
		)`)
		args = append(args, p.AccountID, p.ScopeRootID, p.AccountID)
	}
	ctePrefix := ""
	if len(cteParts) > 0 {
		ctePrefix = "WITH RECURSIVE " + strings.Join(cteParts, ", ")
	}

	where := []string{"f.account_id = ?", "f.owned_by_me = 1", "f.trashed = 0"}
	args = append(args, p.AccountID)

	if p.FileType != "" && p.FileType != "all" {
		where = append(where, "f.file_type = ?")
		args = append(args, p.FileType)
	}
	if p.StarredOnly {
		where = append(where, "f.starred = 1")
	}
	if p.ScreenshotOnly {
		where = append(where, "(LOWER(f.name) LIKE '%screenshot%' OR LOWER(f.name) LIKE '%screen shot%' OR LOWER(f.name) LIKE '%tangkap%' OR LOWER(f.name) LIKE 'ss_%')")
	}
	if p.DateFrom != nil {
		where = append(where, "COALESCE(f.created_time, f.modified_time) >= ?")
		args = append(args, p.DateFrom.UTC())
	}
	if p.DateTo != nil {
		where = append(where, "COALESCE(f.created_time, f.modified_time) < ?")
		args = append(args, p.DateTo.UTC())
	}
	for _, kw := range p.Keywords {
		pat := "%" + kw + "%"
		where = append(where, `(
			f.name LIKE ?
			OR COALESCE(p.name, '') LIKE ?
			OR f.place_name LIKE ?
			OR COALESCE(f.ocr_text, '') LIKE ?
			OR COALESCE(si.summary_text, '') LIKE ?
			OR EXISTS (
				SELECT 1 FROM file_tags ft
				INNER JOIN tags t ON t.id = ft.tag_id
				WHERE ft.account_id = f.account_id AND ft.file_id = f.id AND t.name LIKE ?
			)
			OR EXISTS (
				SELECT 1 FROM file_faces ff
				INNER JOIN face_clusters fc ON fc.id = ff.cluster_id AND fc.account_id = ff.account_id
				WHERE ff.account_id = f.account_id AND ff.file_id = f.id AND fc.name <> '' AND fc.name LIKE ?
			)
		)`)
		args = append(args, pat, pat, pat, pat, pat, pat, pat)
	}
	if !p.IncludeProtected {
		where = append(where, "f.id NOT IN (SELECT id FROM hidden_protected)")
	}
	if p.ScopeRootID != "" {
		where = append(where, "f.id IN (SELECT id FROM scoped_tree)", "f.id <> ?")
		args = append(args, p.ScopeRootID)
	}
	args = append(args, p.Limit)

	query := fmt.Sprintf(`
		%s
		SELECT %s
		FROM files f
		LEFT JOIN files p ON p.account_id = f.account_id AND p.id = f.parent_id
		LEFT JOIN protected_folders pf ON pf.account_id = f.account_id AND pf.folder_id = f.id
		LEFT JOIN file_semantic_index si ON si.account_id = f.account_id AND si.file_id = f.id
		WHERE %s
		ORDER BY f.is_folder DESC, COALESCE(f.created_time, f.modified_time) DESC
		LIMIT ?
	`, ctePrefix, fileSelectCols, strings.Join(where, " AND "))

	rows, err := d.sql.QueryContext(ctx, query, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	items, err := scanFiles(rows)
	if err != nil {
		return nil, err
	}
	if err := d.AttachTags(ctx, p.AccountID, items); err != nil {
		return nil, err
	}
	if err := d.AttachFolderSizes(ctx, p.AccountID, items, false); err != nil {
		return nil, err
	}
	return items, nil
}

func (d *DB) GetFilesByIDs(ctx context.Context, accountID int64, ids []string) ([]model.FileRecord, error) {
	if len(ids) == 0 {
		return []model.FileRecord{}, nil
	}
	placeholders := strings.TrimSuffix(strings.Repeat("?,", len(ids)), ",")
	args := make([]any, 0, len(ids)+1)
	args = append(args, accountID)
	for _, id := range ids {
		args = append(args, id)
	}
	rows, err := d.sql.QueryContext(ctx, fmt.Sprintf(`
		SELECT %s
		FROM files f
		LEFT JOIN files p ON p.account_id = f.account_id AND p.id = f.parent_id
		LEFT JOIN protected_folders pf ON pf.account_id = f.account_id AND pf.folder_id = f.id
		WHERE f.account_id = ? AND f.trashed = 0 AND f.id IN (%s)
	`, fileSelectCols, placeholders), args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	items, err := scanFiles(rows)
	if err != nil {
		return nil, err
	}
	_ = d.AttachTags(ctx, accountID, items)
	_ = d.AttachFolderSizes(ctx, accountID, items, false)
	return items, nil
}

func (d *DB) GetSemanticIndexStats(ctx context.Context, accountID int64) (SemanticIndexStats, error) {
	var st SemanticIndexStats
	_ = d.sql.QueryRowContext(ctx, `
		SELECT COUNT(*) FROM files WHERE account_id = ? AND owned_by_me = 1 AND trashed = 0 AND is_folder = 0
	`, accountID).Scan(&st.TotalFiles)
	err := d.sql.QueryRowContext(ctx, `
		SELECT
			COALESCE(SUM(CASE WHEN si.embed_dim > 0 THEN 1 ELSE 0 END), 0),
			COALESCE(SUM(CASE WHEN si.visual_done = 1 THEN 1 ELSE 0 END), 0)
		FROM file_semantic_index si
		INNER JOIN files f ON f.account_id = si.account_id AND f.id = si.file_id AND f.trashed = 0
		WHERE si.account_id = ?
	`, accountID).Scan(&st.IndexedFiles, &st.VisualIndexed)
	return st, err
}

func (d *DB) LoadSemanticVectors(ctx context.Context, p SmartSearchParams) ([]SemanticVectorRow, error) {
	var (
		cteParts []string
		args     []any
	)
	if !p.IncludeProtected {
		cteParts = append(cteParts, `hidden_protected AS (
			SELECT folder_id AS id, 0 AS depth FROM protected_folders WHERE account_id = ?
			UNION ALL
			SELECT f.id, h.depth + 1 FROM files f INNER JOIN hidden_protected h ON f.parent_id = h.id WHERE f.account_id = ? AND h.depth < 32
		)`)
		args = append(args, p.AccountID, p.AccountID)
	}
	if p.ScopeRootID != "" {
		cteParts = append(cteParts, `scoped_tree AS (
			SELECT id, 0 AS depth FROM files WHERE account_id = ? AND id = ?
			UNION ALL
			SELECT f.id, s.depth + 1 FROM files f INNER JOIN scoped_tree s ON f.parent_id = s.id WHERE f.account_id = ? AND s.depth < 32
		)`)
		args = append(args, p.AccountID, p.ScopeRootID, p.AccountID)
	}
	ctePrefix := ""
	if len(cteParts) > 0 {
		ctePrefix = "WITH RECURSIVE " + strings.Join(cteParts, ", ")
	}

	where := []string{"si.account_id = ?", "si.embed_dim > 0", "f.owned_by_me = 1", "f.trashed = 0"}
	args = append(args, p.AccountID)
	if p.FileType != "" && p.FileType != "all" {
		where = append(where, "f.file_type = ?")
		args = append(args, p.FileType)
	}
	if p.StarredOnly {
		where = append(where, "f.starred = 1")
	}
	if p.DateFrom != nil {
		where = append(where, "COALESCE(f.created_time, f.modified_time) >= ?")
		args = append(args, p.DateFrom.UTC())
	}
	if p.DateTo != nil {
		where = append(where, "COALESCE(f.created_time, f.modified_time) < ?")
		args = append(args, p.DateTo.UTC())
	}
	if !p.IncludeProtected {
		where = append(where, "f.id NOT IN (SELECT id FROM hidden_protected)")
	}
	if p.ScopeRootID != "" {
		where = append(where, "f.id IN (SELECT id FROM scoped_tree)", "f.id <> ?")
		args = append(args, p.ScopeRootID)
	}

	rows, err := d.sql.QueryContext(ctx, fmt.Sprintf(`
		%s
		SELECT si.file_id, si.embedding, si.embed_dim, si.embed_scale
		FROM file_semantic_index si
		INNER JOIN files f ON f.account_id = si.account_id AND f.id = si.file_id
		WHERE %s
	`, ctePrefix, strings.Join(where, " AND ")), args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	out := make([]SemanticVectorRow, 0)
	for rows.Next() {
		var r SemanticVectorRow
		if err := rows.Scan(&r.FileID, &r.Embedding, &r.EmbedDim, &r.EmbedScale); err != nil {
			return nil, err
		}
		if len(r.Embedding) > 0 && r.EmbedDim > 0 {
			out = append(out, r)
		}
	}
	return out, rows.Err()
}

func (d *DB) ListSemanticCandidates(ctx context.Context, accountID int64) ([]SemanticCandidate, error) {
	rows, err := d.sql.QueryContext(ctx, fmt.Sprintf(`
		SELECT %s,
		       COALESCE((
		           SELECT GROUP_CONCAT(t.name SEPARATOR ', ')
		           FROM file_tags ft INNER JOIN tags t ON t.id = ft.tag_id
		           WHERE ft.account_id = f.account_id AND ft.file_id = f.id
		       ), '') AS tag_names,
		       COALESCE((
		           SELECT GROUP_CONCAT(DISTINCT fc.name SEPARATOR ', ')
		           FROM file_faces ff INNER JOIN face_clusters fc ON fc.id = ff.cluster_id AND fc.account_id = ff.account_id
		           WHERE ff.account_id = f.account_id AND ff.file_id = f.id AND fc.name <> ''
		       ), '') AS person_names,
		       COALESCE(LEFT(f.ocr_text, 600), '') AS ocr_snippet,
		       COALESCE(si.source_hash, '') AS source_hash,
		       COALESCE(si.visual_done, 0) AS visual_done
		FROM files f
		LEFT JOIN files p ON p.account_id = f.account_id AND p.id = f.parent_id
		LEFT JOIN protected_folders pf ON pf.account_id = f.account_id AND pf.folder_id = f.id
		LEFT JOIN file_semantic_index si ON si.account_id = f.account_id AND si.file_id = f.id
		WHERE f.account_id = ? AND f.owned_by_me = 1 AND f.trashed = 0 AND f.is_folder = 0
		ORDER BY COALESCE(f.created_time, f.modified_time) DESC
	`, fileSelectCols), accountID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	out := make([]SemanticCandidate, 0)
	for rows.Next() {
		var (
			f                                                         model.FileRecord
			starred, trashed, shared, owned, rename, move, trash, del int
			isProtected                                               int
			mod, crt                                                  sql.NullTime
			lat, lon                                                  sql.NullFloat64
			tagNames, personNames, ocrSnippet, sourceHash             string
			visualDone                                                int
		)
		if err := rows.Scan(
			&f.ID, &f.AccountID, &f.Name, &f.MimeType, &f.FileType, &f.IsFolder, &f.ParentID, &f.ParentName,
			&f.Size, &starred, &trashed, &shared, &owned, &rename, &move, &trash, &del, &isProtected,
			&mod, &crt, &lat, &lon, &f.PlaceName, &f.WebViewLink, &f.ThumbnailLink, &f.MD5Checksum,
			&tagNames, &personNames, &ocrSnippet, &sourceHash, &visualDone,
		); err != nil {
			return nil, err
		}
		f.Starred = starred == 1
		f.Trashed = trashed == 1
		f.Shared = shared == 1
		f.OwnedByMe = owned == 1
		f.CanRename = rename == 1
		f.CanMove = move == 1
		f.CanTrash = trash == 1
		f.CanDelete = del == 1
		f.Protected = isProtected == 1
		if mod.Valid {
			t := mod.Time.UTC()
			f.ModifiedTime = &t
		}
		if crt.Valid {
			t := crt.Time.UTC()
			f.CreatedTime = &t
		}
		if lat.Valid && lon.Valid {
			vLat, vLon := lat.Float64, lon.Float64
			f.Latitude = &vLat
			f.Longitude = &vLon
		}
		out = append(out, SemanticCandidate{
			File:        f,
			TagNames:    tagNames,
			PersonNames: personNames,
			OCRSnippet:  ocrSnippet,
			SourceHash:  sourceHash,
			VisualDone:  visualDone == 1,
		})
	}
	return out, rows.Err()
}

func (d *DB) UpsertSemanticEntry(ctx context.Context, accountID int64, fileID, summary string, embedding []byte, dim int, scale float32, sourceHash string, visualDone bool) error {
	_, err := d.sql.ExecContext(ctx, `
		INSERT INTO file_semantic_index (account_id, file_id, summary_text, embedding, embed_dim, embed_scale, source_hash, visual_done, indexed_at)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?, UTC_TIMESTAMP())
		ON DUPLICATE KEY UPDATE
			summary_text = VALUES(summary_text),
			embedding = VALUES(embedding),
			embed_dim = VALUES(embed_dim),
			embed_scale = VALUES(embed_scale),
			source_hash = VALUES(source_hash),
			visual_done = GREATEST(visual_done, VALUES(visual_done)),
			indexed_at = UTC_TIMESTAMP()
	`, accountID, fileID, summary, embedding, dim, scale, sourceHash, visualDone)
	return err
}

func (d *DB) ClearSemanticIndex(ctx context.Context, accountID int64) error {
	_, err := d.sql.ExecContext(ctx, `DELETE FROM file_semantic_index WHERE account_id = ?`, accountID)
	return err
}
