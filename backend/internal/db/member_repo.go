package db

import (
	"context"
	"database/sql"
	"errors"
	"strings"

	"lvnpeace/backend/internal/model"
)

func normalizeAccessMode(mode string) string {
	if strings.EqualFold(strings.TrimSpace(mode), "readonly") {
		return "readonly"
	}
	return "sandbox"
}

func (d *DB) CreateMember(ctx context.Context, m model.Member) (*model.Member, error) {
	mode := normalizeAccessMode(m.AccessMode)
	res, err := d.sql.ExecContext(ctx, `
		INSERT INTO members (account_id, display_name, home_folder_id, access_mode, can_trash_own, passphrase_hash, active)
		VALUES (?, ?, ?, ?, ?, ?, 1)
	`, m.AccountID, strings.TrimSpace(m.DisplayName), strings.TrimSpace(m.HomeFolderID), mode, m.CanTrashOwn, m.PassphraseHash)
	if err != nil {
		return nil, err
	}
	id, err := res.LastInsertId()
	if err != nil {
		return nil, err
	}
	return d.GetMemberByID(ctx, id)
}

func (d *DB) GetMemberByID(ctx context.Context, id int64) (*model.Member, error) {
	row := d.sql.QueryRowContext(ctx, `
		SELECT m.id, m.account_id, m.display_name, m.home_folder_id, COALESCE(f.name, ''),
		       m.access_mode, m.can_trash_own, m.passphrase_hash, m.active, m.created_at, m.last_login_at
		FROM members m
		LEFT JOIN files f ON f.account_id = m.account_id AND f.id = m.home_folder_id
		WHERE m.id = ?
	`, id)
	var (
		m           model.Member
		canTrashOwn int
		active      int
		lastLogin   sql.NullTime
	)
	if err := row.Scan(
		&m.ID, &m.AccountID, &m.DisplayName, &m.HomeFolderID, &m.HomeFolderName,
		&m.AccessMode, &canTrashOwn, &m.PassphraseHash, &active, &m.CreatedAt, &lastLogin,
	); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return nil, ErrNotFound
		}
		return nil, err
	}
	m.CanTrashOwn = canTrashOwn == 1
	m.Active = active == 1
	if lastLogin.Valid {
		t := lastLogin.Time.UTC()
		m.LastLoginAt = &t
	}
	return &m, nil
}

func (d *DB) ListMembers(ctx context.Context) ([]model.Member, error) {
	return d.queryMembers(ctx, false)
}

func (d *DB) ListActiveMembers(ctx context.Context) ([]model.Member, error) {
	return d.queryMembers(ctx, true)
}

func (d *DB) queryMembers(ctx context.Context, onlyActive bool) ([]model.Member, error) {
	where := ""
	if onlyActive {
		where = "WHERE m.active = 1"
	}
	rows, err := d.sql.QueryContext(ctx, `
		SELECT m.id, m.account_id, m.display_name, m.home_folder_id, COALESCE(f.name, ''),
		       m.access_mode, m.can_trash_own, m.passphrase_hash, m.active, m.created_at, m.last_login_at
		FROM members m
		LEFT JOIN files f ON f.account_id = m.account_id AND f.id = m.home_folder_id
		`+where+`
		ORDER BY m.created_at DESC
	`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	out := make([]model.Member, 0)
	for rows.Next() {
		var (
			m           model.Member
			canTrashOwn int
			active      int
			lastLogin   sql.NullTime
		)
		if err := rows.Scan(
			&m.ID, &m.AccountID, &m.DisplayName, &m.HomeFolderID, &m.HomeFolderName,
			&m.AccessMode, &canTrashOwn, &m.PassphraseHash, &active, &m.CreatedAt, &lastLogin,
		); err != nil {
			return nil, err
		}
		m.CanTrashOwn = canTrashOwn == 1
		m.Active = active == 1
		if lastLogin.Valid {
			t := lastLogin.Time.UTC()
			m.LastLoginAt = &t
		}
		out = append(out, m)
	}
	return out, rows.Err()
}

func (d *DB) UpdateMember(ctx context.Context, id int64, displayName, homeFolderID, accessMode string, canTrashOwn, active bool, passphraseHash string) (*model.Member, error) {
	mode := normalizeAccessMode(accessMode)
	if passphraseHash != "" {
		_, err := d.sql.ExecContext(ctx, `
			UPDATE members
			SET display_name = ?, home_folder_id = ?, access_mode = ?, can_trash_own = ?, active = ?, passphrase_hash = ?
			WHERE id = ?
		`, strings.TrimSpace(displayName), strings.TrimSpace(homeFolderID), mode, canTrashOwn, active, passphraseHash, id)
		if err != nil {
			return nil, err
		}
	} else {
		_, err := d.sql.ExecContext(ctx, `
			UPDATE members
			SET display_name = ?, home_folder_id = ?, access_mode = ?, can_trash_own = ?, active = ?
			WHERE id = ?
		`, strings.TrimSpace(displayName), strings.TrimSpace(homeFolderID), mode, canTrashOwn, active, id)
		if err != nil {
			return nil, err
		}
	}
	return d.GetMemberByID(ctx, id)
}

func (d *DB) TouchMemberLogin(ctx context.Context, id int64) error {
	_, err := d.sql.ExecContext(ctx, `UPDATE members SET last_login_at = UTC_TIMESTAMP() WHERE id = ?`, id)
	return err
}

func (d *DB) DeleteMember(ctx context.Context, id int64) error {
	_, err := d.sql.ExecContext(ctx, `DELETE FROM members WHERE id = ?`, id)
	return err
}
