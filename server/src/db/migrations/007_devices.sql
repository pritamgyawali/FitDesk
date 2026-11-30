-- 007_devices.sql
-- Device authentication, fingerprint mapping, and attendance idempotency.

CREATE TABLE IF NOT EXISTS devices (
  device_id SERIAL PRIMARY KEY,
  gym_id INT NOT NULL REFERENCES gyms(gym_id),
  name VARCHAR(120) NOT NULL,
  secret_hash VARCHAR(64) NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  last_seen_at TIMESTAMP,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_devices_secret_hash ON devices(secret_hash);
CREATE INDEX IF NOT EXISTS idx_devices_gym ON devices(gym_id);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'devices_gym_device_uq'
  ) THEN
    ALTER TABLE devices ADD CONSTRAINT devices_gym_device_uq UNIQUE (gym_id, device_id);
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS member_fingerprints (
  fingerprint_id SERIAL PRIMARY KEY,
  gym_id INT NOT NULL REFERENCES gyms(gym_id),
  device_id INT NOT NULL,
  slot_id INT NOT NULL,
  member_id INT NOT NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'member_fingerprints_gym_device_fk'
  ) THEN
    ALTER TABLE member_fingerprints
      ADD CONSTRAINT member_fingerprints_gym_device_fk
      FOREIGN KEY (gym_id, device_id) REFERENCES devices(gym_id, device_id) ON DELETE CASCADE;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'member_fingerprints_gym_member_fk'
  ) THEN
    ALTER TABLE member_fingerprints
      ADD CONSTRAINT member_fingerprints_gym_member_fk
      FOREIGN KEY (gym_id, member_id) REFERENCES members(gym_id, member_id) ON DELETE CASCADE;
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS idx_member_fingerprints_device_slot ON member_fingerprints(device_id, slot_id);
CREATE INDEX IF NOT EXISTS idx_member_fingerprints_gym_member ON member_fingerprints(gym_id, member_id);

ALTER TABLE devices ALTER COLUMN gym_id SET DEFAULT public.app_gym_id();
ALTER TABLE member_fingerprints ALTER COLUMN gym_id SET DEFAULT public.app_gym_id();

-- Idempotency for device scans
ALTER TABLE attendance ADD COLUMN IF NOT EXISTS event_id VARCHAR(120);
CREATE UNIQUE INDEX IF NOT EXISTS idx_attendance_gym_event_id ON attendance(gym_id, event_id) WHERE event_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS device_scan_events (
  scan_event_id SERIAL PRIMARY KEY,
  gym_id INT NOT NULL REFERENCES gyms(gym_id),
  device_id INT NOT NULL,
  event_id VARCHAR(120) NOT NULL,
  response JSONB NOT NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'device_scan_events_gym_device_fk'
  ) THEN
    ALTER TABLE device_scan_events
      ADD CONSTRAINT device_scan_events_gym_device_fk
      FOREIGN KEY (gym_id, device_id) REFERENCES devices(gym_id, device_id) ON DELETE CASCADE;
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS idx_device_scan_events_gym_event ON device_scan_events(gym_id, event_id);
CREATE INDEX IF NOT EXISTS idx_device_scan_events_gym_device ON device_scan_events(gym_id, device_id, created_at DESC);
ALTER TABLE device_scan_events ALTER COLUMN gym_id SET DEFAULT public.app_gym_id();

-- RLS / grants
DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['devices', 'member_fingerprints', 'device_scan_events'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation ON %I', t);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %I AS PERMISSIVE FOR ALL TO gym_app
         USING (gym_id = public.app_gym_id())
         WITH CHECK (gym_id = public.app_gym_id())', t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %I TO gym_app', t);
  END LOOP;
END $$;

GRANT USAGE, SELECT ON SEQUENCE devices_device_id_seq TO gym_app;
GRANT USAGE, SELECT ON SEQUENCE member_fingerprints_fingerprint_id_seq TO gym_app;
GRANT USAGE, SELECT ON SEQUENCE device_scan_events_scan_event_id_seq TO gym_app;

-- devices table must be readable by owner for auth lookup; owner bypasses RLS anyway.
-- Keep secret_hash only; never store raw secrets.