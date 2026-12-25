package db

import (
	"context"
	"database/sql"
	"errors"
	"strings"
	"time"
)

type ActiveSession struct {
	ID          string    `json:"id"`
	Role        string    `json:"role"`
	MemberID    *int64    `json:"memberId,omitempty"`
	ActorLabel  string    `json:"actorLabel"`
	DeviceLabel string    `json:"deviceLabel"`
	IPAddress   string    `json:"ipAddress"`
	CreatedAt   time.Time `json:"createdAt"`
	LastSeenAt  time.Time `json:"lastSeenAt"`
	ExpiresAt   time.Time `json:"expiresAt"`
}

type AuditLogEntry struct {
	ID        int64     `json:"id"`
	Actor     string    `json:"actor"`
	Action    string    `json:"action"`
	Target    string    `json:"target"`
	IPAddress string    `json:"ipAddress"`
	CreatedAt time.Time `json:"createdAt"`
}

func (d *DB) CreateActiveSession(ctx context.Context, s ActiveSession) error {
	_, err := d.sql.ExecContext(ctx, `
		INSERT INTO active_sessions (id, role, member_id, actor_label, device_label, ip_address, expires_at)
		VALUES (?, ?, ?, ?, ?, ?, ?)
	`, s.ID, s.Role, s.MemberID, s.ActorLabel, s.DeviceLabel, s.IPAddress, s.ExpiresAt.UTC())
	return err
}

func (d *DB) IsSessionActive(ctx context.Context, id string) (bool, error) {
	var ok int
	err := d.sql.QueryRowContext(ctx, `
		SELECT 1
		FROM active_sessions
		WHERE id = ? AND revoked_at IS NULL AND expires_at > UTC_TIMESTAMP()
	`, id).Scan(&ok)
	if errors.Is(err, sql.ErrNoRows) {
		return false, nil
	}
	if err != nil {
		return false, err
	}
	return ok == 1, nil
}

func (d *DB) TouchActiveSession(ctx context.Context, id, ip string) {
	_, _ = d.sql.ExecContext(ctx, `
		UPDATE active_sessions
		SET last_seen_at = UTC_TIMESTAMP(),
		    ip_address = CASE WHEN ? <> '' THEN ? ELSE ip_address END
		WHERE id = ? AND revoked_at IS NULL
	`, ip, ip, id)
}

func (d *DB) RevokeActiveSession(ctx context.Context, id string) error {
	_, err := d.sql.ExecContext(ctx, `
		UPDATE active_sessions
		SET revoked_at = UTC_TIMESTAMP()
		WHERE id = ? AND revoked_at IS NULL
	`, id)
	return err
}

func (d *DB) ListActiveSessions(ctx context.Context) ([]ActiveSession, error) {
	_, _ = d.sql.ExecContext(ctx, `DELETE FROM active_sessions WHERE expires_at < DATE_SUB(UTC_TIMESTAMP(), INTERVAL 7 DAY)`)
	rows, err := d.sql.QueryContext(ctx, `
		SELECT id, role, member_id, actor_label, device_label, ip_address, created_at, last_seen_at, expires_at
		FROM active_sessions
		WHERE revoked_at IS NULL AND expires_at > UTC_TIMESTAMP()
		ORDER BY last_seen_at DESC
		LIMIT 50
	`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	out := make([]ActiveSession, 0)
	for rows.Next() {
		var (
			s   ActiveSession
			mid sql.NullInt64
		)
		if err := rows.Scan(&s.ID, &s.Role, &mid, &s.ActorLabel, &s.DeviceLabel, &s.IPAddress, &s.CreatedAt, &s.LastSeenAt, &s.ExpiresAt); err != nil {
			return nil, err
		}
		if mid.Valid {
			v := mid.Int64
			s.MemberID = &v
		}
		s.CreatedAt = s.CreatedAt.UTC()
		s.LastSeenAt = s.LastSeenAt.UTC()
		s.ExpiresAt = s.ExpiresAt.UTC()
		out = append(out, s)
	}
	return out, rows.Err()
}

func (d *DB) AppendAuditLog(ctx context.Context, actor, action, target, ip string) {
	actor = strings.TrimSpace(actor)
	if actor == "" {
		actor = "Owner"
	}
	if len(target) > 250 {
		target = target[:247] + "..."
	}
	_, _ = d.sql.ExecContext(ctx, `
		INSERT INTO security_audit_logs (actor, action, target, ip_address)
		VALUES (?, ?, ?, ?)
	`, actor, strings.TrimSpace(action), strings.TrimSpace(target), strings.TrimSpace(ip))
	_, _ = d.sql.ExecContext(ctx, `
		DELETE FROM security_audit_logs
		WHERE id NOT IN (
			SELECT id FROM (
				SELECT id FROM security_audit_logs ORDER BY id DESC LIMIT 200
			) keep_rows
		)
	`)
}

func (d *DB) ListAuditLogs(ctx context.Context, limit int) ([]AuditLogEntry, error) {
	if limit <= 0 || limit > 100 {
		limit = 40
	}
	rows, err := d.sql.QueryContext(ctx, `
		SELECT id, actor, action, target, ip_address, created_at
		FROM security_audit_logs
		ORDER BY id DESC
		LIMIT ?
	`, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	out := make([]AuditLogEntry, 0)
	for rows.Next() {
		var e AuditLogEntry
		if err := rows.Scan(&e.ID, &e.Actor, &e.Action, &e.Target, &e.IPAddress, &e.CreatedAt); err != nil {
			return nil, err
		}
		e.CreatedAt = e.CreatedAt.UTC()
		out = append(out, e)
	}
	return out, rows.Err()
}

func (d *DB) ListOldTrashedFileIDs(ctx context.Context, accountID int64, olderThanDays int, limit int) ([]string, error) {
	if olderThanDays <= 0 {
		return nil, nil
	}
	if limit <= 0 || limit > 500 {
		limit = 200
	}
	cutoff := time.Now().UTC().AddDate(0, 0, -olderThanDays)
	rows, err := d.sql.QueryContext(ctx, `
		SELECT id
		FROM files
		WHERE account_id = ? AND owned_by_me = 1 AND trashed = 1 AND can_delete = 1
		  AND modified_time IS NOT NULL AND modified_time < ?
		ORDER BY modified_time ASC
		LIMIT ?
	`, accountID, cutoff, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := make([]string, 0)
	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err != nil {
			return nil, err
		}
		out = append(out, id)
	}
	return out, rows.Err()
}
