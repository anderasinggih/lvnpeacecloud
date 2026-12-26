package db

import (
	"context"
	"database/sql"
	"errors"
	"time"
)

type UploadSession struct {
	ID            string
	AccountID     int64
	ParentID      string
	FileName      string
	MimeType      string
	TotalSize     int64
	UploadURL     string
	UploadedBytes int64
	CreatedAt     time.Time
	UpdatedAt     time.Time
}

func (d *DB) CreateUploadSession(ctx context.Context, s UploadSession) error {
	_, err := d.sql.ExecContext(ctx, `
		INSERT INTO upload_sessions (id, account_id, parent_id, file_name, mime_type, total_size, upload_url, uploaded_bytes)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?)
	`, s.ID, s.AccountID, s.ParentID, s.FileName, s.MimeType, s.TotalSize, s.UploadURL, s.UploadedBytes)
	return err
}

func (d *DB) GetUploadSession(ctx context.Context, id string) (*UploadSession, error) {
	var s UploadSession
	err := d.sql.QueryRowContext(ctx, `
		SELECT id, account_id, parent_id, file_name, mime_type, total_size, upload_url, uploaded_bytes, created_at, updated_at
		FROM upload_sessions
		WHERE id = ?
	`, id).Scan(
		&s.ID, &s.AccountID, &s.ParentID, &s.FileName, &s.MimeType,
		&s.TotalSize, &s.UploadURL, &s.UploadedBytes, &s.CreatedAt, &s.UpdatedAt,
	)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, ErrNotFound
	}
	if err != nil {
		return nil, err
	}
	return &s, nil
}

func (d *DB) GetLatestUploadSessionForAccount(ctx context.Context, accountID int64) (*UploadSession, error) {
	var s UploadSession
	err := d.sql.QueryRowContext(ctx, `
		SELECT id, account_id, parent_id, file_name, mime_type, total_size, upload_url, uploaded_bytes, created_at, updated_at
		FROM upload_sessions
		WHERE account_id = ? AND created_at >= DATE_SUB(UTC_TIMESTAMP(), INTERVAL 15 MINUTE)
		ORDER BY created_at DESC
		LIMIT 1
	`, accountID).Scan(
		&s.ID, &s.AccountID, &s.ParentID, &s.FileName, &s.MimeType,
		&s.TotalSize, &s.UploadURL, &s.UploadedBytes, &s.CreatedAt, &s.UpdatedAt,
	)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, ErrNotFound
	}
	if err != nil {
		return nil, err
	}
	return &s, nil
}

func (d *DB) UpdateUploadSessionOffset(ctx context.Context, id string, uploadedBytes int64) error {
	_, err := d.sql.ExecContext(ctx, `
		UPDATE upload_sessions SET uploaded_bytes = ? WHERE id = ?
	`, uploadedBytes, id)
	return err
}

func (d *DB) DeleteUploadSession(ctx context.Context, id string) error {
	_, err := d.sql.ExecContext(ctx, `DELETE FROM upload_sessions WHERE id = ?`, id)
	return err
}

func (d *DB) PruneExpiredUploadSessions(ctx context.Context, maxAge time.Duration) error {
	cutoff := time.Now().UTC().Add(-maxAge)
	_, err := d.sql.ExecContext(ctx, `DELETE FROM upload_sessions WHERE updated_at < ?`, cutoff)
	return err
}
