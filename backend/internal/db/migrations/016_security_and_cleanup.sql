CREATE TABLE IF NOT EXISTS active_sessions (
  id VARCHAR(64) NOT NULL PRIMARY KEY,
  role VARCHAR(16) NOT NULL DEFAULT 'owner',
  member_id INT NULL,
  actor_label VARCHAR(120) NOT NULL DEFAULT 'Owner',
  device_label VARCHAR(120) NOT NULL DEFAULT 'Browser',
  ip_address VARCHAR(64) NOT NULL DEFAULT '',
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  last_seen_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  expires_at DATETIME NOT NULL,
  revoked_at DATETIME NULL,
  INDEX idx_sessions_active (revoked_at, expires_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS security_audit_logs (
  id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
  actor VARCHAR(120) NOT NULL DEFAULT 'Owner',
  action VARCHAR(64) NOT NULL,
  target VARCHAR(255) NOT NULL DEFAULT '',
  ip_address VARCHAR(64) NOT NULL DEFAULT '',
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_audit_created (created_at DESC)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

ALTER TABLE accounts ADD COLUMN auto_clean_trash_days INT NOT NULL DEFAULT 0 AFTER media_geo_synced;
