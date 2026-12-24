-- 002_file_capabilities.sql: Mirror Google Drive ownership and per-file edit/trash capabilities

ALTER TABLE files
    ADD COLUMN owned_by_me TINYINT(1) NOT NULL DEFAULT 1 AFTER shared,
    ADD COLUMN can_rename TINYINT(1) NOT NULL DEFAULT 1 AFTER owned_by_me,
    ADD COLUMN can_move TINYINT(1) NOT NULL DEFAULT 1 AFTER can_rename,
    ADD COLUMN can_trash TINYINT(1) NOT NULL DEFAULT 1 AFTER can_move,
    ADD COLUMN can_delete TINYINT(1) NOT NULL DEFAULT 1 AFTER can_trash;
