-- 001_init.sql: Long-term multi-account & passkey-first schema (MySQL 8.0+ / MariaDB 10.3+)

CREATE TABLE IF NOT EXISTS owner (
    id TINYINT PRIMARY KEY,
    user_handle VARBINARY(64) NOT NULL,
    owner_email VARCHAR(255) NOT NULL,
    display_name VARCHAR(255) NOT NULL,
    passphrase_hash VARCHAR(255) NOT NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS passkeys (
    id INT AUTO_INCREMENT PRIMARY KEY,
    credential_id VARBINARY(512) NOT NULL UNIQUE,
    credential_json MEDIUMBLOB NOT NULL,
    name VARCHAR(128) NOT NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    last_used_at DATETIME NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS accounts (
    id INT AUTO_INCREMENT PRIMARY KEY,
    provider VARCHAR(32) NOT NULL DEFAULT 'gdrive',
    email VARCHAR(255) NOT NULL,
    display_name VARCHAR(255) NOT NULL DEFAULT '',
    avatar_url TEXT NOT NULL,
    encrypted_token MEDIUMBLOB NOT NULL,
    root_folder_id VARCHAR(128) NOT NULL DEFAULT '',
    start_page_token VARCHAR(128) NOT NULL DEFAULT '',
    webhook_channel_id VARCHAR(128) NOT NULL DEFAULT '',
    webhook_resource_id VARCHAR(255) NOT NULL DEFAULT '',
    webhook_expires_at DATETIME NULL,
    sync_status VARCHAR(32) NOT NULL DEFAULT 'idle',
    last_sync_error TEXT NOT NULL,
    indexed_count INT NOT NULL DEFAULT 0,
    storage_used BIGINT NOT NULL DEFAULT 0,
    storage_limit BIGINT NOT NULL DEFAULT 0,
    last_full_sync_at DATETIME NULL,
    last_delta_sync_at DATETIME NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY uk_accounts_provider_email (provider, email),
    INDEX idx_accounts_webhook (webhook_channel_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS files (
    account_id INT NOT NULL,
    id VARCHAR(128) NOT NULL,
    name VARCHAR(512) NOT NULL,
    mime_type VARCHAR(255) NOT NULL,
    file_type VARCHAR(24) NOT NULL DEFAULT 'other',
    is_folder TINYINT(1) NOT NULL DEFAULT 0,
    parent_id VARCHAR(128) NOT NULL DEFAULT '',
    size BIGINT NOT NULL DEFAULT 0,
    starred TINYINT(1) NOT NULL DEFAULT 0,
    trashed TINYINT(1) NOT NULL DEFAULT 0,
    shared TINYINT(1) NOT NULL DEFAULT 0,
    modified_time DATETIME NULL,
    created_time DATETIME NULL,
    web_view_link VARCHAR(1024) NOT NULL DEFAULT '',
    thumbnail_link VARCHAR(1024) NOT NULL DEFAULT '',
    md5_checksum VARCHAR(64) NOT NULL DEFAULT '',
    PRIMARY KEY (account_id, id),
    INDEX idx_files_browse_name (account_id, trashed, parent_id, is_folder, name(191)),
    INDEX idx_files_browse_mod (account_id, trashed, parent_id, is_folder, modified_time),
    INDEX idx_files_browse_size (account_id, trashed, parent_id, is_folder, size),
    INDEX idx_files_type (account_id, trashed, file_type, modified_time),
    INDEX idx_files_starred (account_id, trashed, starred, modified_time),
    INDEX idx_files_recent (account_id, trashed, is_folder, modified_time),
    FULLTEXT INDEX ft_files_name (name),
    CONSTRAINT fk_files_account FOREIGN KEY (account_id) REFERENCES accounts(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS tags (
    id INT AUTO_INCREMENT PRIMARY KEY,
    account_id INT NOT NULL,
    name VARCHAR(64) NOT NULL,
    color VARCHAR(16) NOT NULL DEFAULT '#2563eb',
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY uk_tags_account_name (account_id, name),
    CONSTRAINT fk_tags_account FOREIGN KEY (account_id) REFERENCES accounts(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS file_tags (
    account_id INT NOT NULL,
    file_id VARCHAR(128) NOT NULL,
    tag_id INT NOT NULL,
    PRIMARY KEY (account_id, file_id, tag_id),
    INDEX idx_file_tags_tag (tag_id),
    CONSTRAINT fk_ft_tag FOREIGN KEY (tag_id) REFERENCES tags(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS share_links (
    id INT AUTO_INCREMENT PRIMARY KEY,
    account_id INT NOT NULL,
    slug VARCHAR(64) NOT NULL UNIQUE,
    file_id VARCHAR(128) NOT NULL,
    password_hash VARCHAR(255) NOT NULL DEFAULT '',
    expires_at DATETIME NULL,
    download_count INT NOT NULL DEFAULT 0,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    INDEX idx_shares_account_file (account_id, file_id),
    CONSTRAINT fk_shares_account FOREIGN KEY (account_id) REFERENCES accounts(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
