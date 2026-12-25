package db

import (
	"context"
	"database/sql"
	"errors"
	"strings"
	"time"
)

type ShortcutToken struct {
	AccountID   int64      `json:"accountId"`
	TokenHash   string     `json:"-"`
	FolderID    string     `json:"folderId"`
	FolderName  string     `json:"folderName"`
	LastUsedAt  *time.Time `json:"lastUsedAt"`
	UploadCount int        `json:"uploadCount"`
	CreatedAt   time.Time  `json:"createdAt"`
}

func (d *DB) UpsertShortcutToken(ctx context.Context, accountID int64, tokenHash, folderID, folderName string) error {
	if strings.TrimSpace(folderName) == "" {
		folderName = "Camera Roll"
	}
	_, err := d.sql.ExecContext(ctx, `
		INSERT INTO shortcut_tokens (account_id, token_hash, folder_id, folder_name)
		VALUES (?, ?, ?, ?)
		ON DUPLICATE KEY UPDATE
			token_hash = VALUES(token_hash),
			folder_id = IF(VALUES(folder_id) <> '', VALUES(folder_id), folder_id),
			folder_name = IF(VALUES(folder_name) <> '', VALUES(folder_name), folder_name),
			created_at = CURRENT_TIMESTAMP
	`, accountID, tokenHash, strings.TrimSpace(folderID), strings.TrimSpace(folderName))
	return err
}

func (d *DB) UpdateShortcutFolder(ctx context.Context, accountID int64, folderID, folderName string) error {
	if strings.TrimSpace(folderName) == "" {
		folderName = "Camera Roll"
	}
	_, err := d.sql.ExecContext(ctx, `
		UPDATE shortcut_tokens
		SET folder_id = ?, folder_name = ?
		WHERE account_id = ?
	`, strings.TrimSpace(folderID), strings.TrimSpace(folderName), accountID)
	return err
}

func (d *DB) GetShortcutTokenByAccount(ctx context.Context, accountID int64) (*ShortcutToken, error) {
	var t ShortcutToken
	var lastUsed sql.NullTime
	err := d.sql.QueryRowContext(ctx, `
		SELECT account_id, token_hash, folder_id, folder_name, last_used_at, upload_count, created_at
		FROM shortcut_tokens
		WHERE account_id = ?
	`, accountID).Scan(&t.AccountID, &t.TokenHash, &t.FolderID, &t.FolderName, &lastUsed, &t.UploadCount, &t.CreatedAt)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, ErrNotFound
	}
	if err != nil {
		return nil, err
	}
	if lastUsed.Valid {
		u := lastUsed.Time.UTC()
		t.LastUsedAt = &u
	}
	return &t, nil
}

func (d *DB) GetShortcutTokenByHash(ctx context.Context, tokenHash string) (*ShortcutToken, error) {
	var t ShortcutToken
	var lastUsed sql.NullTime
	err := d.sql.QueryRowContext(ctx, `
		SELECT account_id, token_hash, folder_id, folder_name, last_used_at, upload_count, created_at
		FROM shortcut_tokens
		WHERE token_hash = ?
	`, tokenHash).Scan(&t.AccountID, &t.TokenHash, &t.FolderID, &t.FolderName, &lastUsed, &t.UploadCount, &t.CreatedAt)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, ErrNotFound
	}
	if err != nil {
		return nil, err
	}
	if lastUsed.Valid {
		u := lastUsed.Time.UTC()
		t.LastUsedAt = &u
	}
	return &t, nil
}

func (d *DB) TouchShortcutToken(ctx context.Context, accountID int64, uploaded int) {
	if uploaded < 0 {
		uploaded = 0
	}
	_, _ = d.sql.ExecContext(ctx, `
		UPDATE shortcut_tokens
		SET last_used_at = CURRENT_TIMESTAMP,
		    upload_count = upload_count + ?
		WHERE account_id = ?
	`, uploaded, accountID)
}

func (d *DB) DeleteShortcutToken(ctx context.Context, accountID int64) error {
	_, err := d.sql.ExecContext(ctx, `DELETE FROM shortcut_tokens WHERE account_id = ?`, accountID)
	return err
}

func (d *DB) HasDuplicateInFolder(ctx context.Context, accountID int64, parentID, md5Hex, name string, size int64) (bool, error) {
	var hit int
	err := d.sql.QueryRowContext(ctx, `
		SELECT 1
		FROM files
		WHERE account_id = ? AND owned_by_me = 1 AND trashed = 0 AND is_folder = 0
		  AND parent_id = ?
		  AND (
			(? <> '' AND md5_checksum = ?)
			OR (LOWER(name) = LOWER(?) AND size = ?)
		  )
		LIMIT 1
	`, accountID, parentID, md5Hex, md5Hex, name, size).Scan(&hit)
	if errors.Is(err, sql.ErrNoRows) {
		return false, nil
	}
	if err != nil {
		return false, err
	}
	return hit == 1, nil
}
