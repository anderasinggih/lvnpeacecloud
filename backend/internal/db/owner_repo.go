package db

import (
	"context"
	"database/sql"
	"errors"
	"time"

	"lvnpeace/backend/internal/model"
)

func (d *DB) GetOwner(ctx context.Context) (*model.Owner, error) {
	var o model.Owner
	err := d.sql.QueryRowContext(ctx, `
		SELECT id, user_handle, owner_email, display_name, passphrase_hash, created_at
		FROM owner WHERE id = 1
	`).Scan(&o.ID, &o.UserHandle, &o.OwnerEmail, &o.DisplayName, &o.PassphraseHash, &o.CreatedAt)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, ErrNotFound
	}
	if err != nil {
		return nil, err
	}
	return &o, nil
}

func (d *DB) CreateOwner(ctx context.Context, userHandle []byte, email, displayName, passphraseHash string) (*model.Owner, error) {
	_, err := d.sql.ExecContext(ctx, `
		INSERT INTO owner (id, user_handle, owner_email, display_name, passphrase_hash)
		VALUES (1, ?, ?, ?, ?)
	`, userHandle, email, displayName, passphraseHash)
	if err != nil {
		return nil, err
	}
	return d.GetOwner(ctx)
}

func (d *DB) UpdateOwnerPassphrase(ctx context.Context, passphraseHash string) error {
	_, err := d.sql.ExecContext(ctx, `UPDATE owner SET passphrase_hash = ? WHERE id = 1`, passphraseHash)
	return err
}

func (d *DB) ListPasskeys(ctx context.Context) ([]model.PasskeyRecord, error) {
	rows, err := d.sql.QueryContext(ctx, `
		SELECT id, credential_id, credential_json, name, created_at, last_used_at
		FROM passkeys ORDER BY created_at DESC
	`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	out := make([]model.PasskeyRecord, 0)
	for rows.Next() {
		var p model.PasskeyRecord
		var lastUsed sql.NullTime
		if err := rows.Scan(&p.ID, &p.CredentialID, &p.CredentialJSON, &p.Name, &p.CreatedAt, &lastUsed); err != nil {
			return nil, err
		}
		if lastUsed.Valid {
			t := lastUsed.Time.UTC()
			p.LastUsedAt = &t
		}
		out = append(out, p)
	}
	return out, rows.Err()
}

func (d *DB) CreatePasskey(ctx context.Context, credID, credJSON []byte, name string) (model.PasskeyRecord, error) {
	res, err := d.sql.ExecContext(ctx, `
		INSERT INTO passkeys (credential_id, credential_json, name)
		VALUES (?, ?, ?)
	`, credID, credJSON, name)
	if err != nil {
		return model.PasskeyRecord{}, err
	}
	id, err := res.LastInsertId()
	if err != nil {
		return model.PasskeyRecord{}, err
	}
	return model.PasskeyRecord{
		ID:             id,
		CredentialID:   credID,
		CredentialJSON: credJSON,
		Name:           name,
		CreatedAt:      time.Now().UTC(),
	}, nil
}

func (d *DB) UpdatePasskeyCredential(ctx context.Context, credID, credJSON []byte) error {
	_, err := d.sql.ExecContext(ctx, `
		UPDATE passkeys SET credential_json = ?, last_used_at = ? WHERE credential_id = ?
	`, credJSON, time.Now().UTC(), credID)
	return err
}

func (d *DB) DeletePasskey(ctx context.Context, id int64) error {
	_, err := d.sql.ExecContext(ctx, `DELETE FROM passkeys WHERE id = ?`, id)
	return err
}
