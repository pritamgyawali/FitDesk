ALTER TABLE payments ADD COLUMN IF NOT EXISTS status VARCHAR NOT NULL DEFAULT 'completed';
ALTER TABLE payments ADD COLUMN IF NOT EXISTS created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP;
ALTER TABLE members ADD COLUMN IF NOT EXISTS rfid_card_uid VARCHAR;
ALTER TABLE memberships ADD COLUMN IF NOT EXISTS paused_from DATE;

CREATE UNIQUE INDEX IF NOT EXISTS idx_members_rfid ON members(rfid_card_uid) WHERE rfid_card_uid IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_members_name ON members(full_name);
CREATE INDEX IF NOT EXISTS idx_memberships_member ON memberships(member_id, expiry_date DESC);
CREATE INDEX IF NOT EXISTS idx_attendance_date ON attendance(date DESC);
