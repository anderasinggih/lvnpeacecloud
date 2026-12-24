package db

import (
	"context"
	"database/sql"
	"errors"
	"strings"
	"time"
)

type WebDAVCredential struct {
	AccountID    int64      `json:"accountId"`
	Username     string     `json:"username"`
	PasswordHash string     `json:"-"`
	CreatedAt    time.Time  `json:"createdAt"`
	LastUsedAt   *time.Time `json:"lastUsedAt"`
}

func (d *DB) UpsertWebDAVCredential(ctx context.Context, accountID int64, username, passwordHash string) error {
	_, err := d.sql.ExecContext(ctx, `
		INSERT INTO webdav_credentials (account_id, username, password_hash)
		VALUES (?, ?, ?)
		ON DUPLICATE KEY UPDATE
			username = VALUES(username),
			password_hash = VALUES(password_hash),
			created_at = CURRENT_TIMESTAMP,
			last_used_at = NULL
	`, accountID, strings.ToLower(strings.TrimSpace(username)), passwordHash)
	return err
}

func (d *DB) GetWebDAVCredentialByAccount(ctx context.Context, accountID int64) (*WebDAVCredential, error) {
	var c WebDAVCredential
	var lastUsed sql.NullTime
	err := d.sql.QueryRowContext(ctx, `
		SELECT account_id, username, password_hash, created_at, last_used_at
		FROM webdav_credentials
		WHERE account_id = ?
	`, accountID).Scan(&c.AccountID, &c.Username, &c.PasswordHash, &c.CreatedAt, &lastUsed)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, ErrNotFound
	}
	if err != nil {
		return nil, err
	}
	if lastUsed.Valid {
		t := lastUsed.Time
		c.LastUsedAt = &t
	}
	return &c, nil
}

func (d *DB) GetWebDAVCredentialByUsername(ctx context.Context, username string) (*WebDAVCredential, error) {
	var c WebDAVCredential
	var lastUsed sql.NullTime
	err := d.sql.QueryRowContext(ctx, `
		SELECT account_id, username, password_hash, created_at, last_used_at
		FROM webdav_credentials
		WHERE username = ?
	`, strings.ToLower(strings.TrimSpace(username))).Scan(&c.AccountID, &c.Username, &c.PasswordHash, &c.CreatedAt, &lastUsed)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, ErrNotFound
	}
	if err != nil {
		return nil, err
	}
	if lastUsed.Valid {
		t := lastUsed.Time
		c.LastUsedAt = &t
	}
	return &c, nil
}

func (d *DB) TouchWebDAVCredential(ctx context.Context, accountID int64) {
	_, _ = d.sql.ExecContext(ctx, `UPDATE webdav_credentials SET last_used_at = CURRENT_TIMESTAMP WHERE account_id = ?`, accountID)
}

func (d *DB) DeleteWebDAVCredential(ctx context.Context, accountID int64) error {
	_, err := d.sql.ExecContext(ctx, `DELETE FROM webdav_credentials WHERE account_id = ?`, accountID)
	return err
}
