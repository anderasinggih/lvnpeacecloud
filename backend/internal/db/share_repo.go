package db

import (
	"context"
	"database/sql"
	"errors"
	"time"

	"lvnpeace/backend/internal/model"
)

func (d *DB) CreateShareLink(ctx context.Context, accountID int64, slug, fileID, passwordHash string, expiresAt *time.Time) (model.ShareLink, error) {
	var exp sql.NullTime
	if expiresAt != nil {
		exp = sql.NullTime{Time: expiresAt.UTC(), Valid: true}
	}
	res, err := d.sql.ExecContext(ctx, `
		INSERT INTO share_links (account_id, slug, file_id, password_hash, expires_at)
		VALUES (?, ?, ?, ?, ?)
	`, accountID, slug, fileID, passwordHash, exp)
	if err != nil {
		return model.ShareLink{}, err
	}
	id, err := res.LastInsertId()
	if err != nil {
		return model.ShareLink{}, err
	}
	return model.ShareLink{
		ID:          id,
		AccountID:   accountID,
		Slug:        slug,
		FileID:      fileID,
		HasPassword: passwordHash != "",
		ExpiresAt:   expiresAt,
		CreatedAt:   time.Now().UTC(),
	}, nil
}

func (d *DB) GetShareBySlug(ctx context.Context, slug string) (*model.ShareLink, error) {
	var (
		sl       model.ShareLink
		isFolder int
		exp      sql.NullTime
	)
	err := d.sql.QueryRowContext(ctx, `
		SELECT sl.id, sl.account_id, sl.slug, sl.file_id,
		       COALESCE(f.name, ''), COALESCE(f.mime_type, ''), COALESCE(f.size, 0), COALESCE(f.is_folder, 0),
		       sl.password_hash, sl.expires_at, sl.download_count, sl.created_at
		FROM share_links sl
		LEFT JOIN files f ON f.account_id = sl.account_id AND f.id = sl.file_id
		WHERE sl.slug = ?
	`, slug).Scan(
		&sl.ID, &sl.AccountID, &sl.Slug, &sl.FileID,
		&sl.FileName, &sl.FileMimeType, &sl.FileSize, &isFolder,
		&sl.PasswordHash, &exp, &sl.DownloadCount, &sl.CreatedAt,
	)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, ErrNotFound
	}
	if err != nil {
		return nil, err
	}
	sl.IsFolder = isFolder == 1
	sl.HasPassword = sl.PasswordHash != ""
	if exp.Valid {
		t := exp.Time.UTC()
		sl.ExpiresAt = &t
	}
	return &sl, nil
}

func (d *DB) ListShares(ctx context.Context, accountID int64, fileID string) ([]model.ShareLink, error) {
	query := `
		SELECT sl.id, sl.account_id, sl.slug, sl.file_id,
		       COALESCE(f.name, ''), COALESCE(f.mime_type, ''), COALESCE(f.size, 0), COALESCE(f.is_folder, 0),
		       sl.password_hash, sl.expires_at, sl.download_count, sl.created_at
		FROM share_links sl
		LEFT JOIN files f ON f.account_id = sl.account_id AND f.id = sl.file_id
		WHERE sl.account_id = ?
	`
	args := []any{accountID}
	if fileID != "" {
		query += ` AND sl.file_id = ?`
		args = append(args, fileID)
	}
	query += ` ORDER BY sl.created_at DESC`

	rows, err := d.sql.QueryContext(ctx, query, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	list := make([]model.ShareLink, 0)
	for rows.Next() {
		var (
			sl       model.ShareLink
			isFolder int
			exp      sql.NullTime
		)
		if err := rows.Scan(
			&sl.ID, &sl.AccountID, &sl.Slug, &sl.FileID,
			&sl.FileName, &sl.FileMimeType, &sl.FileSize, &isFolder,
			&sl.PasswordHash, &exp, &sl.DownloadCount, &sl.CreatedAt,
		); err != nil {
			return nil, err
		}
		sl.IsFolder = isFolder == 1
		sl.HasPassword = sl.PasswordHash != ""
		if exp.Valid {
			t := exp.Time.UTC()
			sl.ExpiresAt = &t
		}
		list = append(list, sl)
	}
	return list, rows.Err()
}

func (d *DB) DeleteShareLink(ctx context.Context, accountID, id int64) error {
	_, err := d.sql.ExecContext(ctx, `DELETE FROM share_links WHERE account_id = ? AND id = ?`, accountID, id)
	return err
}

func (d *DB) IncrementShareDownload(ctx context.Context, id int64) error {
	_, err := d.sql.ExecContext(ctx, `UPDATE share_links SET download_count = download_count + 1 WHERE id = ?`, id)
	return err
}
