package db

import (
	"context"
	"database/sql"
	"errors"
	"strings"
	"time"
)

type OrganizerConfig struct {
	EncryptedAPIKey []byte
	Model           string
	Endpoint        string
	UpdatedAt       time.Time
}

func (d *DB) GetOrganizerConfig(ctx context.Context) (*OrganizerConfig, error) {
	var c OrganizerConfig
	err := d.sql.QueryRowContext(ctx, `
		SELECT encrypted_api_key, model, endpoint, updated_at
		FROM organizer_config
		WHERE id = 1
	`).Scan(&c.EncryptedAPIKey, &c.Model, &c.Endpoint, &c.UpdatedAt)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, ErrNotFound
	}
	if err != nil {
		return nil, err
	}
	return &c, nil
}

func (d *DB) UpsertOrganizerConfig(ctx context.Context, encKey []byte, model, endpoint string) error {
	_, err := d.sql.ExecContext(ctx, `
		INSERT INTO organizer_config (id, encrypted_api_key, model, endpoint)
		VALUES (1, ?, ?, ?)
		ON DUPLICATE KEY UPDATE
			encrypted_api_key = VALUES(encrypted_api_key),
			model = VALUES(model),
			endpoint = VALUES(endpoint)
	`, encKey, strings.TrimSpace(model), strings.TrimSpace(endpoint))
	return err
}

func (d *DB) DeleteOrganizerConfig(ctx context.Context) error {
	_, err := d.sql.ExecContext(ctx, `DELETE FROM organizer_config WHERE id = 1`)
	return err
}
