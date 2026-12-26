package db

import (
	"context"
	"database/sql"
	"encoding/json"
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

func encodeFolderIDs(ids []string) string {
	seen := make(map[string]struct{}, len(ids))
	clean := make([]string, 0, len(ids))
	for _, raw := range ids {
		id := strings.TrimSpace(raw)
		if id == "" || id == "root" {
			continue
		}
		if _, ok := seen[id]; !ok {
			seen[id] = struct{}{}
			clean = append(clean, id)
		}
	}
	b, _ := json.Marshal(clean)
	return string(b)
}

func decodeFolderIDs(raw sql.NullString, homeFolderID string) []string {
	if raw.Valid && strings.TrimSpace(raw.String) != "" {
		var ids []string
		if err := json.Unmarshal([]byte(raw.String), &ids); err == nil {
			out := make([]string, 0, len(ids))
			seen := make(map[string]struct{}, len(ids))
			for _, id := range ids {
				id = strings.TrimSpace(id)
				if id == "" {
					continue
				}
				if _, ok := seen[id]; !ok {
					seen[id] = struct{}{}
					out = append(out, id)
				}
			}
			return out
		}
	}
	if homeFolderID != "" {
		return []string{homeFolderID}
	}
	return []string{}
}

func (d *DB) attachWritableFolderNames(ctx context.Context, m *model.Member) {
	ids := m.EffectiveWritableFolders()
	if len(ids) == 0 {
		m.WritableFolderNames = []string{}
		return
	}
	placeholders := strings.TrimSuffix(strings.Repeat("?,", len(ids)), ",")
	args := make([]any, 0, len(ids)+1)
	args = append(args, m.AccountID)
	for _, id := range ids {
		args = append(args, id)
	}
	rows, err := d.sql.QueryContext(ctx, `SELECT id, name FROM files WHERE account_id = ? AND id IN (`+placeholders+`)`, args...)
	if err != nil {
		return
	}
	defer rows.Close()
	nameByID := make(map[string]string, len(ids))
	for rows.Next() {
		var id, name string
		if err := rows.Scan(&id, &name); err == nil {
			nameByID[id] = name
		}
	}
	names := make([]string, 0, len(ids))
	for _, id := range ids {
		if n := nameByID[id]; n != "" {
			names = append(names, n)
		}
	}
	m.WritableFolderNames = names
}

func (d *DB) CreateMember(ctx context.Context, m model.Member) (*model.Member, error) {
	mode := normalizeAccessMode(m.AccessMode)
	writableJSON := encodeFolderIDs(m.WritableFolderIDs)
	res, err := d.sql.ExecContext(ctx, `
		INSERT INTO members (account_id, display_name, home_folder_id, writable_folder_ids, access_mode, can_trash_own, passphrase_hash, active)
		VALUES (?, ?, ?, ?, ?, ?, ?, 1)
	`, m.AccountID, strings.TrimSpace(m.DisplayName), strings.TrimSpace(m.HomeFolderID), writableJSON, mode, m.CanTrashOwn, m.PassphraseHash)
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
		SELECT m.id, m.account_id, m.display_name, COALESCE(m.accent_color, 'blue'), m.home_folder_id, COALESCE(f.name, ''),
		       m.writable_folder_ids, m.access_mode, m.can_trash_own, m.passphrase_hash, m.active, m.created_at, m.last_login_at
		FROM members m
		LEFT JOIN files f ON f.account_id = m.account_id AND f.id = m.home_folder_id
		WHERE m.id = ?
	`, id)
	var (
		m           model.Member
		writableRaw sql.NullString
		canTrashOwn int
		active      int
		lastLogin   sql.NullTime
	)
	if err := row.Scan(
		&m.ID, &m.AccountID, &m.DisplayName, &m.AccentColor, &m.HomeFolderID, &m.HomeFolderName,
		&writableRaw, &m.AccessMode, &canTrashOwn, &m.PassphraseHash, &active, &m.CreatedAt, &lastLogin,
	); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return nil, ErrNotFound
		}
		return nil, err
	}
	if m.AccentColor == "" {
		m.AccentColor = "blue"
	}
	m.WritableFolderIDs = decodeFolderIDs(writableRaw, m.HomeFolderID)
	m.CanTrashOwn = canTrashOwn == 1
	m.Active = active == 1
	if lastLogin.Valid {
		t := lastLogin.Time.UTC()
		m.LastLoginAt = &t
	}
	d.attachWritableFolderNames(ctx, &m)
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
		SELECT m.id, m.account_id, m.display_name, COALESCE(m.accent_color, 'blue'), m.home_folder_id, COALESCE(f.name, ''),
		       m.writable_folder_ids, m.access_mode, m.can_trash_own, m.passphrase_hash, m.active, m.created_at, m.last_login_at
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
			writableRaw sql.NullString
			canTrashOwn int
			active      int
			lastLogin   sql.NullTime
		)
		if err := rows.Scan(
			&m.ID, &m.AccountID, &m.DisplayName, &m.AccentColor, &m.HomeFolderID, &m.HomeFolderName,
			&writableRaw, &m.AccessMode, &canTrashOwn, &m.PassphraseHash, &active, &m.CreatedAt, &lastLogin,
		); err != nil {
			return nil, err
		}
		if m.AccentColor == "" {
			m.AccentColor = "blue"
		}
		m.WritableFolderIDs = decodeFolderIDs(writableRaw, m.HomeFolderID)
		m.CanTrashOwn = canTrashOwn == 1
		m.Active = active == 1
		if lastLogin.Valid {
			t := lastLogin.Time.UTC()
			m.LastLoginAt = &t
		}
		out = append(out, m)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	for i := range out {
		d.attachWritableFolderNames(ctx, &out[i])
	}
	return out, nil
}

func (d *DB) UpdateMember(ctx context.Context, id int64, displayName, homeFolderID string, writableFolderIDs []string, accessMode string, canTrashOwn, active bool, passphraseHash string) (*model.Member, error) {
	mode := normalizeAccessMode(accessMode)
	writableJSON := encodeFolderIDs(writableFolderIDs)
	if passphraseHash != "" {
		_, err := d.sql.ExecContext(ctx, `
			UPDATE members
			SET display_name = ?, home_folder_id = ?, writable_folder_ids = ?, access_mode = ?, can_trash_own = ?, active = ?, passphrase_hash = ?
			WHERE id = ?
		`, strings.TrimSpace(displayName), strings.TrimSpace(homeFolderID), writableJSON, mode, canTrashOwn, active, passphraseHash, id)
		if err != nil {
			return nil, err
		}
	} else {
		_, err := d.sql.ExecContext(ctx, `
			UPDATE members
			SET display_name = ?, home_folder_id = ?, writable_folder_ids = ?, access_mode = ?, can_trash_own = ?, active = ?
			WHERE id = ?
		`, strings.TrimSpace(displayName), strings.TrimSpace(homeFolderID), writableJSON, mode, canTrashOwn, active, id)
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

func (d *DB) UpdateMemberAccent(ctx context.Context, id int64, accent string) error {
	_, err := d.sql.ExecContext(ctx, `UPDATE members SET accent_color = ? WHERE id = ?`, accent, id)
	return err
}

func (d *DB) DeleteMember(ctx context.Context, id int64) error {
	_, err := d.sql.ExecContext(ctx, `DELETE FROM members WHERE id = ?`, id)
	return err
}
