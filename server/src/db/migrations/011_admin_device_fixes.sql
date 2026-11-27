-- 011_admin_device_fixes.sql
-- Fix device online status timezone handling and add admin-friendly device fields.

ALTER TABLE devices
  ALTER COLUMN last_seen_at TYPE TIMESTAMPTZ
  USING CASE
    WHEN last_seen_at IS NULL THEN NULL
    ELSE last_seen_at AT TIME ZONE 'UTC'
  END;

-- Ensure last_seen_at updates are fast to compare in SQL
CREATE INDEX IF NOT EXISTS idx_devices_last_seen_at ON devices(last_seen_at DESC);