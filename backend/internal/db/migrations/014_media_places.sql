ALTER TABLE files ADD COLUMN latitude DOUBLE NULL AFTER media_date_checked;
ALTER TABLE files ADD COLUMN longitude DOUBLE NULL AFTER latitude;
ALTER TABLE files ADD COLUMN place_name VARCHAR(160) NOT NULL DEFAULT '' AFTER longitude;
ALTER TABLE files ADD COLUMN media_geo_checked TINYINT(1) NOT NULL DEFAULT 0 AFTER place_name;
ALTER TABLE accounts ADD COLUMN media_geo_synced TINYINT(1) NOT NULL DEFAULT 0 AFTER media_dates_synced;
CREATE INDEX idx_files_place ON files (account_id, place_name);
