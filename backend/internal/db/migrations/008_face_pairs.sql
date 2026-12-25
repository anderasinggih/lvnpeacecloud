CREATE TABLE IF NOT EXISTS face_dismissed_pairs (
    account_id INT NOT NULL,
    cluster_a BIGINT NOT NULL,
    cluster_b BIGINT NOT NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (account_id, cluster_a, cluster_b),
    CONSTRAINT fk_fdp_account FOREIGN KEY (account_id) REFERENCES accounts(id) ON DELETE CASCADE,
    CONSTRAINT fk_fdp_a FOREIGN KEY (cluster_a) REFERENCES face_clusters(id) ON DELETE CASCADE,
    CONSTRAINT fk_fdp_b FOREIGN KEY (cluster_b) REFERENCES face_clusters(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
