CREATE TABLE IF NOT EXISTS face_clusters (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    account_id BIGINT NOT NULL,
    name VARCHAR(191) NOT NULL DEFAULT '',
    cover_file_id VARCHAR(191) NOT NULL DEFAULT '',
    face_box VARCHAR(128) NOT NULL DEFAULT '',
    centroid LONGTEXT NOT NULL,
    sample_count INT NOT NULL DEFAULT 1,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    INDEX idx_fc_account (account_id),
    CONSTRAINT fk_fc_account FOREIGN KEY (account_id) REFERENCES storage_accounts(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS file_faces (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    account_id BIGINT NOT NULL,
    file_id VARCHAR(191) NOT NULL,
    cluster_id BIGINT NOT NULL,
    face_box VARCHAR(128) NOT NULL DEFAULT '',
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    INDEX idx_ff_account_file (account_id, file_id),
    INDEX idx_ff_cluster (cluster_id),
    CONSTRAINT fk_ff_cluster FOREIGN KEY (cluster_id) REFERENCES face_clusters(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS face_scan_state (
    account_id BIGINT NOT NULL,
    file_id VARCHAR(191) NOT NULL,
    face_count INT NOT NULL DEFAULT 0,
    scanned_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (account_id, file_id),
    CONSTRAINT fk_fss_account FOREIGN KEY (account_id) REFERENCES storage_accounts(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
