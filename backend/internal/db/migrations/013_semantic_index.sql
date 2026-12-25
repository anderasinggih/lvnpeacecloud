CREATE TABLE IF NOT EXISTS file_semantic_index (
    account_id   INT          NOT NULL,
    file_id      VARCHAR(128) NOT NULL,
    summary_text TEXT         NOT NULL,
    embedding    MEDIUMBLOB   NULL,
    embed_dim    SMALLINT     NOT NULL DEFAULT 0,
    embed_scale  FLOAT        NOT NULL DEFAULT 1.0,
    source_hash  VARCHAR(64)  NOT NULL DEFAULT '',
    visual_done  TINYINT(1)   NOT NULL DEFAULT 0,
    indexed_at   DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (account_id, file_id),
    INDEX idx_sem_account (account_id, visual_done),
    CONSTRAINT fk_sem_account FOREIGN KEY (account_id) REFERENCES accounts(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
