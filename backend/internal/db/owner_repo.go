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
		SELECT id, user_handle, owner_email, display_name, COALESCE(accent_color, 'blue'), passphrase_hash, created_at
		FROM owner WHERE id = 1
	`).Scan(&o.ID, &o.UserHandle, &o.OwnerEmail, &o.DisplayName, &o.AccentColor, &o.PassphraseHash, &o.CreatedAt)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, ErrNotFound
	}
	if err != nil {
		return nil, err
	}
	if o.AccentColor == "" {
		o.AccentColor = "blue"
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

func (d *DB) UpdateOwnerAccent(ctx context.Context, accent string) error {
	_, err := d.sql.ExecContext(ctx, `UPDATE owner SET accent_color = ? WHERE id = 1`, accent)
	return err
}

func scanPasskeys(rows *sql.Rows) ([]model.PasskeyRecord, error) {
	out := make([]model.PasskeyRecord, 0)
	for rows.Next() {
		var p model.PasskeyRecord
		var memberID sql.NullInt64
		var lastUsed sql.NullTime
		if err := rows.Scan(&p.ID, &memberID, &p.CredentialID, &p.CredentialJSON, &p.Name, &p.CreatedAt, &lastUsed); err != nil {
			return nil, err
		}
		if memberID.Valid {
			v := memberID.Int64
			p.MemberID = &v
		}
		if lastUsed.Valid {
			t := lastUsed.Time.UTC()
			p.LastUsedAt = &t
		}
		out = append(out, p)
	}
	return out, rows.Err()
}

func (d *DB) ListPasskeys(ctx context.Context) ([]model.PasskeyRecord, error) {
	rows, err := d.sql.QueryContext(ctx, `
		SELECT p.id, p.member_id, p.credential_id, p.credential_json, p.name, p.created_at, p.last_used_at
		FROM passkeys p
		LEFT JOIN members m ON m.id = p.member_id
		WHERE p.member_id IS NULL OR m.active = 1
		ORDER BY p.created_at DESC
	`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	return scanPasskeys(rows)
}

func (d *DB) ListOwnerPasskeys(ctx context.Context) ([]model.PasskeyRecord, error) {
	rows, err := d.sql.QueryContext(ctx, `
		SELECT id, member_id, credential_id, credential_json, name, created_at, last_used_at
		FROM passkeys WHERE member_id IS NULL ORDER BY created_at DESC
	`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	return scanPasskeys(rows)
}

func (d *DB) ListMemberPasskeys(ctx context.Context, memberID int64) ([]model.PasskeyRecord, error) {
	rows, err := d.sql.QueryContext(ctx, `
		SELECT id, member_id, credential_id, credential_json, name, created_at, last_used_at
		FROM passkeys WHERE member_id = ? ORDER BY created_at DESC
	`, memberID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	return scanPasskeys(rows)
}

func (d *DB) GetPasskeyByCredID(ctx context.Context, credID []byte) (*model.PasskeyRecord, error) {
	var p model.PasskeyRecord
	var memberID sql.NullInt64
	var lastUsed sql.NullTime
	err := d.sql.QueryRowContext(ctx, `
		SELECT id, member_id, credential_id, credential_json, name, created_at, last_used_at
		FROM passkeys WHERE credential_id = ?
	`, credID).Scan(&p.ID, &memberID, &p.CredentialID, &p.CredentialJSON, &p.Name, &p.CreatedAt, &lastUsed)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, ErrNotFound
	}
	if err != nil {
		return nil, err
	}
	if memberID.Valid {
		v := memberID.Int64
		p.MemberID = &v
	}
	if lastUsed.Valid {
		t := lastUsed.Time.UTC()
		p.LastUsedAt = &t
	}
	return &p, nil
}

func (d *DB) CreatePasskey(ctx context.Context, memberID *int64, credID, credJSON []byte, name string) (model.PasskeyRecord, error) {
	var res sql.Result
	var err error
	if memberID != nil {
		res, err = d.sql.ExecContext(ctx, `
			INSERT INTO passkeys (member_id, credential_id, credential_json, name)
			VALUES (?, ?, ?, ?)
		`, *memberID, credID, credJSON, name)
	} else {
		res, err = d.sql.ExecContext(ctx, `
			INSERT INTO passkeys (member_id, credential_id, credential_json, name)
			VALUES (NULL, ?, ?, ?)
		`, credID, credJSON, name)
	}
	if err != nil {
		return model.PasskeyRecord{}, err
	}
	id, err := res.LastInsertId()
	if err != nil {
		return model.PasskeyRecord{}, err
	}
	return model.PasskeyRecord{
		ID:             id,
		MemberID:       memberID,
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

func (d *DB) DeletePasskeyForPrincipal(ctx context.Context, id int64, memberID *int64) error {
	if memberID != nil {
		_, err := d.sql.ExecContext(ctx, `DELETE FROM passkeys WHERE id = ? AND member_id = ?`, id, *memberID)
		return err
	}
	_, err := d.sql.ExecContext(ctx, `DELETE FROM passkeys WHERE id = ? AND member_id IS NULL`, id)
	return err
}

func (d *DB) DeleteMemberPasskeys(ctx context.Context, memberID int64) error {
	_, err := d.sql.ExecContext(ctx, `DELETE FROM passkeys WHERE member_id = ?`, memberID)
	return err
}
