package db

import (
	"context"
	"database/sql"
	"errors"
	"strings"
	"time"
)

type ShortcutToken struct {
	AccountID      int64      `json:"accountId"`
	TokenHash      string     `json:"-"`
	FolderID       string     `json:"folderId"`
	FolderName     string     `json:"folderName"`
	DuplicateMode  string     `json:"duplicateMode"`
	DuplicateScope string     `json:"duplicateScope"`
	LastUsedAt     *time.Time `json:"lastUsedAt"`
	UploadCount    int        `json:"uploadCount"`
	CreatedAt      time.Time  `json:"createdAt"`
}

func NormalizeShortcutDuplicateMode(raw string) string {
	switch strings.ToLower(strings.TrimSpace(raw)) {
	case "replace":
		return "replace"
	case "keep_both":
		return "keep_both"
	default:
		return "skip"
	}
}

func NormalizeShortcutDuplicateScope(raw string) string {
	if strings.EqualFold(strings.TrimSpace(raw), "drive") {
		return "drive"
	}
	return "folder"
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

func (d *DB) UpdateShortcutSettings(ctx context.Context, accountID int64, folderID, folderName, duplicateMode, duplicateScope string) error {
	if strings.TrimSpace(folderName) == "" {
		folderName = "Camera Roll"
	}
	mode := NormalizeShortcutDuplicateMode(duplicateMode)
	scope := NormalizeShortcutDuplicateScope(duplicateScope)
	_, err := d.sql.ExecContext(ctx, `
		UPDATE shortcut_tokens
		SET folder_id = ?, folder_name = ?, duplicate_mode = ?, duplicate_scope = ?
		WHERE account_id = ?
	`, strings.TrimSpace(folderID), strings.TrimSpace(folderName), mode, scope, accountID)
	return err
}

func (d *DB) GetShortcutTokenByAccount(ctx context.Context, accountID int64) (*ShortcutToken, error) {
	var t ShortcutToken
	var lastUsed sql.NullTime
	err := d.sql.QueryRowContext(ctx, `
		SELECT account_id, token_hash, folder_id, folder_name,
		       COALESCE(duplicate_mode, 'skip'), COALESCE(duplicate_scope, 'folder'),
		       last_used_at, upload_count, created_at
		FROM shortcut_tokens
		WHERE account_id = ?
	`, accountID).Scan(&t.AccountID, &t.TokenHash, &t.FolderID, &t.FolderName, &t.DuplicateMode, &t.DuplicateScope, &lastUsed, &t.UploadCount, &t.CreatedAt)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, ErrNotFound
	}
	if err != nil {
		return nil, err
	}
	t.DuplicateMode = NormalizeShortcutDuplicateMode(t.DuplicateMode)
	t.DuplicateScope = NormalizeShortcutDuplicateScope(t.DuplicateScope)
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
		SELECT account_id, token_hash, folder_id, folder_name,
		       COALESCE(duplicate_mode, 'skip'), COALESCE(duplicate_scope, 'folder'),
		       last_used_at, upload_count, created_at
		FROM shortcut_tokens
		WHERE token_hash = ?
	`, tokenHash).Scan(&t.AccountID, &t.TokenHash, &t.FolderID, &t.FolderName, &t.DuplicateMode, &t.DuplicateScope, &lastUsed, &t.UploadCount, &t.CreatedAt)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, ErrNotFound
	}
	if err != nil {
		return nil, err
	}
	t.DuplicateMode = NormalizeShortcutDuplicateMode(t.DuplicateMode)
	t.DuplicateScope = NormalizeShortcutDuplicateScope(t.DuplicateScope)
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

func (d *DB) FindShortcutDuplicate(ctx context.Context, accountID int64, parentID, scope, mode, md5Hex, name string, size int64) (string, bool, error) {
	scope = NormalizeShortcutDuplicateScope(scope)
	mode = NormalizeShortcutDuplicateMode(mode)

	var id string
	var err error

	if scope == "drive" {
		if mode == "replace" {
			err = d.sql.QueryRowContext(ctx, `
				SELECT id
				FROM files
				WHERE account_id = ? AND owned_by_me = 1 AND trashed = 0 AND is_folder = 0
				  AND (
					(? <> '' AND md5_checksum = ?)
					OR (parent_id = ? AND LOWER(name) = LOWER(?))
				  )
				ORDER BY (parent_id = ?) DESC, modified_time DESC
				LIMIT 1
			`, accountID, md5Hex, md5Hex, parentID, name, parentID).Scan(&id)
		} else {
			err = d.sql.QueryRowContext(ctx, `
				SELECT id
				FROM files
				WHERE account_id = ? AND owned_by_me = 1 AND trashed = 0 AND is_folder = 0
				  AND (
					(? <> '' AND md5_checksum = ?)
					OR (parent_id = ? AND LOWER(name) = LOWER(?) AND size = ?)
				  )
				LIMIT 1
			`, accountID, md5Hex, md5Hex, parentID, name, size).Scan(&id)
		}
	} else {
		if mode == "replace" {
			err = d.sql.QueryRowContext(ctx, `
				SELECT id
				FROM files
				WHERE account_id = ? AND owned_by_me = 1 AND trashed = 0 AND is_folder = 0
				  AND parent_id = ?
				  AND (
					(? <> '' AND md5_checksum = ?)
					OR LOWER(name) = LOWER(?)
				  )
				ORDER BY (LOWER(name) = LOWER(?)) DESC, modified_time DESC
				LIMIT 1
			`, accountID, parentID, md5Hex, md5Hex, name, name).Scan(&id)
		} else {
			err = d.sql.QueryRowContext(ctx, `
				SELECT id
				FROM files
				WHERE account_id = ? AND owned_by_me = 1 AND trashed = 0 AND is_folder = 0
				  AND parent_id = ?
				  AND (
					(? <> '' AND md5_checksum = ?)
					OR (LOWER(name) = LOWER(?) AND size = ?)
				  )
				LIMIT 1
			`, accountID, parentID, md5Hex, md5Hex, name, size).Scan(&id)
		}
	}

	if errors.Is(err, sql.ErrNoRows) {
		return "", false, nil
	}
	if err != nil {
		return "", false, err
	}
	return id, id != "", nil
}
