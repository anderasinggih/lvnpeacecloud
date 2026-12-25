ALTER TABLE files ADD COLUMN media_date_checked TINYINT(1) NOT NULL DEFAULT 0 AFTER created_time;
ALTER TABLE accounts ADD COLUMN media_dates_synced TINYINT(1) NOT NULL DEFAULT 0 AFTER last_delta_sync_at;
