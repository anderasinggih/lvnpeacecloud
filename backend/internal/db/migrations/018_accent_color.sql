ALTER TABLE owner ADD COLUMN accent_color VARCHAR(32) NOT NULL DEFAULT 'blue' AFTER display_name;
ALTER TABLE members ADD COLUMN accent_color VARCHAR(32) NOT NULL DEFAULT 'blue' AFTER display_name;
