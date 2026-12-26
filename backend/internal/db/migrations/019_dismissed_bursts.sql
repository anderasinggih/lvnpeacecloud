CREATE TABLE IF NOT EXISTS dismissed_bursts (
  account_id BIGINT NOT NULL,
  burst_key VARCHAR(191) NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (account_id, burst_key),
  CONSTRAINT fk_dismissed_bursts_account FOREIGN KEY (account_id) REFERENCES accounts(id) ON DELETE CASCADE
);
