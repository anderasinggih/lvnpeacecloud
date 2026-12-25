ALTER TABLE passkeys ADD COLUMN member_id INT NULL AFTER id;
CREATE INDEX idx_passkeys_member ON passkeys (member_id);
