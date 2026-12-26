CREATE TABLE IF NOT EXISTS dismissed_bursts (
  account_id INT NOT NULL,
  burst_key VARCHAR(191) NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (account_id, burst_key),
  CONSTRAINT fk_dismissed_bursts_account FOREIGN KEY (account_id) REFERENCES accounts(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
