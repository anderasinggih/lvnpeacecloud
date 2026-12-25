package db

import (
	"context"
	"database/sql"
	"errors"
	"time"

	"lvnpeace/backend/internal/model"
)

func (d *DB) ListAccounts(ctx context.Context) ([]model.Account, error) {
	rows, err := d.sql.QueryContext(ctx, `
		SELECT id, provider, email, display_name, avatar_url, encrypted_token,
		       root_folder_id, start_page_token, webhook_channel_id, webhook_resource_id, webhook_expires_at,
		       sync_status, last_sync_error, indexed_count, storage_used, storage_limit,
		       last_full_sync_at, last_delta_sync_at, media_dates_synced, media_geo_synced, auto_clean_trash_days, created_at
		FROM accounts ORDER BY id ASC
	`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	list := make([]model.Account, 0)
	for rows.Next() {
		a, err := scanAccount(rows)
		if err != nil {
			return nil, err
		}
		list = append(list, a)
	}
	return list, rows.Err()
}

func (d *DB) GetAccount(ctx context.Context, id int64) (*model.Account, error) {
	row := d.sql.QueryRowContext(ctx, `
		SELECT id, provider, email, display_name, avatar_url, encrypted_token,
		       root_folder_id, start_page_token, webhook_channel_id, webhook_resource_id, webhook_expires_at,
		       sync_status, last_sync_error, indexed_count, storage_used, storage_limit,
		       last_full_sync_at, last_delta_sync_at, media_dates_synced, media_geo_synced, auto_clean_trash_days, created_at
		FROM accounts WHERE id = ?
	`, id)
	a, err := scanAccount(row)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, ErrNotFound
	}
	if err != nil {
		return nil, err
	}
	return &a, nil
}

func (d *DB) GetAccountByWebhookChannel(ctx context.Context, channelID string) (*model.Account, error) {
	row := d.sql.QueryRowContext(ctx, `
		SELECT id, provider, email, display_name, avatar_url, encrypted_token,
		       root_folder_id, start_page_token, webhook_channel_id, webhook_resource_id, webhook_expires_at,
		       sync_status, last_sync_error, indexed_count, storage_used, storage_limit,
		       last_full_sync_at, last_delta_sync_at, media_dates_synced, media_geo_synced, auto_clean_trash_days, created_at
		FROM accounts WHERE webhook_channel_id = ?
	`, channelID)
	a, err := scanAccount(row)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, ErrNotFound
	}
	if err != nil {
		return nil, err
	}
	return &a, nil
}

func (d *DB) UpsertAccount(ctx context.Context, provider, email, displayName, avatarURL string, encryptedToken []byte) (*model.Account, error) {
	_, err := d.sql.ExecContext(ctx, `
		INSERT INTO accounts (provider, email, display_name, avatar_url, encrypted_token, last_sync_error)
		VALUES (?, ?, ?, ?, ?, '')
		ON DUPLICATE KEY UPDATE
			display_name = VALUES(display_name),
			avatar_url = VALUES(avatar_url),
			encrypted_token = VALUES(encrypted_token)
	`, provider, email, displayName, avatarURL, encryptedToken)
	if err != nil {
		return nil, err
	}

	var id int64
	if err := d.sql.QueryRowContext(ctx, `SELECT id FROM accounts WHERE provider = ? AND email = ?`, provider, email).Scan(&id); err != nil {
		return nil, err
	}
	return d.GetAccount(ctx, id)
}

func (d *DB) UpdateAccountToken(ctx context.Context, id int64, encryptedToken []byte) error {
	_, err := d.sql.ExecContext(ctx, `UPDATE accounts SET encrypted_token = ? WHERE id = ?`, encryptedToken, id)
	return err
}

func (d *DB) DeleteAccount(ctx context.Context, id int64) error {
	_, err := d.sql.ExecContext(ctx, `DELETE FROM accounts WHERE id = ?`, id)
	return err
}

func (d *DB) SetAccountSyncRunning(ctx context.Context, id int64) error {
	_, err := d.sql.ExecContext(ctx, `UPDATE accounts SET sync_status = 'syncing', last_sync_error = '' WHERE id = ?`, id)
	return err
}

func (d *DB) SetAccountSyncError(ctx context.Context, id int64, errMsg string) error {
	_, err := d.sql.ExecContext(ctx, `UPDATE accounts SET sync_status = 'error', last_sync_error = ? WHERE id = ?`, errMsg, id)
	return err
}

func (d *DB) UpdateAccountSyncProgress(ctx context.Context, id int64, rootFolderID string, indexedCount int, used, limit int64) error {
	_, err := d.sql.ExecContext(ctx, `
		UPDATE accounts
		SET root_folder_id = CASE WHEN ? <> '' THEN ? ELSE root_folder_id END,
		    indexed_count = ?,
		    storage_used = ?,
		    storage_limit = ?
		WHERE id = ?
	`, rootFolderID, rootFolderID, indexedCount, used, limit, id)
	return err
}

func (d *DB) CompleteAccountFullSync(ctx context.Context, id int64, rootID, startPageToken string, count int, used, limit int64) error {
	now := time.Now().UTC()
	_, err := d.sql.ExecContext(ctx, `
		UPDATE accounts
		SET root_folder_id = ?,
		    start_page_token = ?,
		    sync_status = 'idle',
		    last_sync_error = '',
		    indexed_count = ?,
		    storage_used = ?,
		    storage_limit = ?,
		    last_full_sync_at = ?,
		    last_delta_sync_at = ?,
		    media_dates_synced = 1,
		    media_geo_synced = 1
		WHERE id = ?
	`, rootID, startPageToken, count, used, limit, now, now, id)
	return err
}

func (d *DB) MarkAccountMediaDatesSynced(ctx context.Context, id int64) error {
	_, err := d.sql.ExecContext(ctx, `UPDATE accounts SET media_dates_synced = 1 WHERE id = ?`, id)
	return err
}

func (d *DB) MarkAccountMediaGeoSynced(ctx context.Context, id int64) error {
	_, err := d.sql.ExecContext(ctx, `UPDATE accounts SET media_geo_synced = 1 WHERE id = ?`, id)
	return err
}

func (d *DB) UpdateAccountAutoCleanTrashDays(ctx context.Context, id int64, days int) error {
	if days < 0 {
		days = 0
	}
	if days > 365 {
		days = 365
	}
	_, err := d.sql.ExecContext(ctx, `UPDATE accounts SET auto_clean_trash_days = ? WHERE id = ?`, days, id)
	return err
}

func (d *DB) CompleteAccountDeltaSync(ctx context.Context, id int64, newToken string, used, limit int64) error {
	now := time.Now().UTC()
	_, err := d.sql.ExecContext(ctx, `
		UPDATE accounts
		SET start_page_token = ?,
		    sync_status = 'idle',
		    last_sync_error = '',
		    indexed_count = (SELECT COUNT(*) FROM files WHERE account_id = ? AND trashed = 0),
		    storage_used = CASE WHEN ? > 0 THEN ? ELSE storage_used END,
		    storage_limit = CASE WHEN ? > 0 THEN ? ELSE storage_limit END,
		    last_delta_sync_at = ?
		WHERE id = ?
	`, newToken, id, used, used, limit, limit, now, id)
	return err
}

func (d *DB) AdjustAccountStorageUsed(ctx context.Context, id, deltaBytes int64) error {
	_, err := d.sql.ExecContext(ctx, `
		UPDATE accounts
		SET storage_used = GREATEST(0, CAST(storage_used AS SIGNED) + ?),
		    indexed_count = (SELECT COUNT(*) FROM files WHERE account_id = ? AND trashed = 0)
		WHERE id = ?
	`, deltaBytes, id, id)
	return err
}

func (d *DB) UpdateAccountQuota(ctx context.Context, id, used, limit int64) error {
	_, err := d.sql.ExecContext(ctx, `
		UPDATE accounts
		SET storage_used = ?,
		    storage_limit = CASE WHEN ? > 0 THEN ? ELSE storage_limit END
		WHERE id = ?
	`, used, limit, limit, id)
	return err
}

func (d *DB) UpdateAccountWebhook(ctx context.Context, id int64, channelID, resourceID string, expiresAt *time.Time) error {
	var exp sql.NullTime
	if expiresAt != nil {
		exp = sql.NullTime{Time: expiresAt.UTC(), Valid: true}
	}
	_, err := d.sql.ExecContext(ctx, `
		UPDATE accounts
		SET webhook_channel_id = ?, webhook_resource_id = ?, webhook_expires_at = ?
		WHERE id = ?
	`, channelID, resourceID, exp, id)
	return err
}

type scanner interface {
	Scan(dest ...any) error
}

func scanAccount(s scanner) (model.Account, error) {
	var (
		a          model.Account
		webhookExp sql.NullTime
		fullSync   sql.NullTime
		deltaSync  sql.NullTime
	)
	err := s.Scan(
		&a.ID, &a.Provider, &a.Email, &a.DisplayName, &a.AvatarURL, &a.EncryptedToken,
		&a.RootFolderID, &a.StartPageToken, &a.WebhookChannelID, &a.WebhookResource, &webhookExp,
		&a.SyncStatus, &a.LastSyncError, &a.IndexedCount, &a.StorageUsed, &a.StorageLimit,
		&fullSync, &deltaSync, &a.MediaDatesSynced, &a.MediaGeoSynced, &a.AutoCleanTrashDays, &a.CreatedAt,
	)
	if err != nil {
		return a, err
	}
	if webhookExp.Valid {
		t := webhookExp.Time.UTC()
		a.WebhookExpiresAt = &t
	}
	if fullSync.Valid {
		t := fullSync.Time.UTC()
		a.LastFullSyncAt = &t
	}
	if deltaSync.Valid {
		t := deltaSync.Time.UTC()
		a.LastDeltaSyncAt = &t
	}
	return a, nil
}
