ALTER TABLE shortcut_tokens
  ADD COLUMN duplicate_mode VARCHAR(16) NOT NULL DEFAULT 'skip' AFTER folder_name,
  ADD COLUMN duplicate_scope VARCHAR(16) NOT NULL DEFAULT 'folder' AFTER duplicate_mode;
