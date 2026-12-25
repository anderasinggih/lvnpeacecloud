package db

import (
	"context"
	"strings"

	"lvnpeace/backend/internal/model"
)

func (d *DB) ListTags(ctx context.Context, accountID int64) ([]model.Tag, error) {
	return d.ListTagsScoped(ctx, accountID, "")
}

func (d *DB) ListTagsScoped(ctx context.Context, accountID int64, scopeRootID string) ([]model.Tag, error) {
	if scopeRootID != "" {
		rows, err := d.sql.QueryContext(ctx, `
			WITH RECURSIVE sub AS (
				SELECT id, 0 AS depth FROM files WHERE account_id = ? AND id = ?
				UNION ALL
				SELECT f.id, s.depth + 1 FROM files f
				INNER JOIN sub s ON f.parent_id = s.id
				WHERE f.account_id = ? AND s.depth < 32
			)
			SELECT t.id, t.account_id, t.name, t.color, COUNT(f.id) AS file_count
			FROM tags t
			INNER JOIN file_tags ft ON ft.tag_id = t.id AND ft.account_id = t.account_id
			INNER JOIN sub s ON s.id = ft.file_id
			INNER JOIN files f ON f.account_id = ft.account_id AND f.id = ft.file_id AND f.trashed = 0 AND f.id <> ?
			WHERE t.account_id = ?
			GROUP BY t.id, t.account_id, t.name, t.color
			ORDER BY t.name ASC
		`, accountID, scopeRootID, accountID, scopeRootID, accountID)
		if err != nil {
			return nil, err
		}
		defer rows.Close()
		tags := make([]model.Tag, 0)
		for rows.Next() {
			var t model.Tag
			if err := rows.Scan(&t.ID, &t.AccountID, &t.Name, &t.Color, &t.FileCount); err != nil {
				return nil, err
			}
			tags = append(tags, t)
		}
		return tags, rows.Err()
	}

	rows, err := d.sql.QueryContext(ctx, `
		SELECT t.id, t.account_id, t.name, t.color, COUNT(f.id) AS file_count
		FROM tags t
		LEFT JOIN file_tags ft ON ft.tag_id = t.id
		LEFT JOIN files f ON f.account_id = ft.account_id AND f.id = ft.file_id AND f.trashed = 0
		WHERE t.account_id = ?
		GROUP BY t.id, t.account_id, t.name, t.color
		ORDER BY t.name ASC
	`, accountID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	tags := make([]model.Tag, 0)
	for rows.Next() {
		var t model.Tag
		if err := rows.Scan(&t.ID, &t.AccountID, &t.Name, &t.Color, &t.FileCount); err != nil {
			return nil, err
		}
		tags = append(tags, t)
	}
	return tags, rows.Err()
}

func (d *DB) CreateTag(ctx context.Context, accountID int64, name, color string) (model.Tag, error) {
	name = strings.TrimSpace(name)
	if color == "" {
		color = "#2563eb"
	}
	res, err := d.sql.ExecContext(ctx, `INSERT INTO tags (account_id, name, color) VALUES (?, ?, ?)`, accountID, name, color)
	if err != nil {
		return model.Tag{}, err
	}
	id, err := res.LastInsertId()
	if err != nil {
		return model.Tag{}, err
	}
	return model.Tag{ID: id, AccountID: accountID, Name: name, Color: color}, nil
}

func (d *DB) DeleteTag(ctx context.Context, accountID, tagID int64) error {
	_, err := d.sql.ExecContext(ctx, `DELETE FROM tags WHERE account_id = ? AND id = ?`, accountID, tagID)
	return err
}

func (d *DB) GetTagsForFile(ctx context.Context, accountID int64, fileID string) ([]model.Tag, error) {
	rows, err := d.sql.QueryContext(ctx, `
		SELECT t.id, t.account_id, t.name, t.color
		FROM tags t
		INNER JOIN file_tags ft ON ft.tag_id = t.id
		WHERE ft.account_id = ? AND ft.file_id = ?
		ORDER BY t.name ASC
	`, accountID, fileID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	tags := make([]model.Tag, 0)
	for rows.Next() {
		var t model.Tag
		if err := rows.Scan(&t.ID, &t.AccountID, &t.Name, &t.Color); err != nil {
			return nil, err
		}
		tags = append(tags, t)
	}
	return tags, rows.Err()
}

func (d *DB) SetFileTags(ctx context.Context, accountID int64, fileID string, tagIDs []int64) error {
	tx, err := d.sql.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()

	if _, err := tx.ExecContext(ctx, `DELETE FROM file_tags WHERE account_id = ? AND file_id = ?`, accountID, fileID); err != nil {
		return err
	}
	for _, tid := range tagIDs {
		if _, err := tx.ExecContext(ctx, `INSERT IGNORE INTO file_tags (account_id, file_id, tag_id) VALUES (?, ?, ?)`, accountID, fileID, tid); err != nil {
			return err
		}
	}
	return tx.Commit()
}

func (d *DB) AttachTags(ctx context.Context, accountID int64, files []model.FileRecord) error {
	if len(files) == 0 {
		return nil
	}
	placeholders := make([]string, len(files))
	args := make([]any, 0, len(files)+1)
	args = append(args, accountID)
	index := make(map[string]int, len(files))
	for i, f := range files {
		placeholders[i] = "?"
		args = append(args, f.ID)
		index[f.ID] = i
	}

	query := `
		SELECT ft.file_id, t.id, t.account_id, t.name, t.color
		FROM file_tags ft
		INNER JOIN tags t ON t.id = ft.tag_id
		WHERE ft.account_id = ? AND ft.file_id IN (` + strings.Join(placeholders, ",") + `)
		ORDER BY t.name ASC
	`
	rows, err := d.sql.QueryContext(ctx, query, args...)
	if err != nil {
		return err
	}
	defer rows.Close()

	for rows.Next() {
		var fileID string
		var t model.Tag
		if err := rows.Scan(&fileID, &t.ID, &t.AccountID, &t.Name, &t.Color); err != nil {
			return err
		}
		if pos, ok := index[fileID]; ok {
			files[pos].Tags = append(files[pos].Tags, t)
		}
	}
	return rows.Err()
}
