CREATE TABLE IF NOT EXISTS members (
    id INT AUTO_INCREMENT PRIMARY KEY,
    account_id INT NOT NULL,
    display_name VARCHAR(128) NOT NULL,
    home_folder_id VARCHAR(128) NOT NULL,
    access_mode VARCHAR(24) NOT NULL DEFAULT 'sandbox',
    can_trash_own TINYINT(1) NOT NULL DEFAULT 1,
    passphrase_hash VARCHAR(255) NOT NULL,
    active TINYINT(1) NOT NULL DEFAULT 1,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    last_login_at DATETIME NULL,
    INDEX idx_members_account (account_id),
    INDEX idx_members_active (active),
    CONSTRAINT fk_members_account FOREIGN KEY (account_id) REFERENCES accounts(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
