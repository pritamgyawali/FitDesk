-- 008_device_enrollment.sql
-- Device management helpers and scan capture sessions for enrolling RFID/fingerprints.

CREATE TABLE IF NOT EXISTS scan_sessions (
  scan_session_id SERIAL PRIMARY KEY,
  gym_id INT NOT NULL REFERENCES gyms(gym_id),
  device_id INT NOT NULL,
  credential_type VARCHAR(20) NOT NULL CHECK (credential_type IN ('rfid', 'fingerprint')),
  target_type VARCHAR(20) NOT NULL CHECK (target_type IN ('member', 'user')),
  target_id INT,
  status VARCHAR(20) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'captured', 'conflict', 'expired', 'cancelled')),
  captured_credential VARCHAR(128),
  conflict_reason TEXT,
  created_by INT,
  expires_at TIMESTAMP NOT NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'scan_sessions_gym_device_fk') THEN
    ALTER TABLE scan_sessions
      ADD CONSTRAINT scan_sessions_gym_device_fk
      FOREIGN KEY (gym_id, device_id) REFERENCES devices(gym_id, device_id) ON DELETE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'scan_sessions_gym_created_by_fk') THEN
    ALTER TABLE scan_sessions
      ADD CONSTRAINT scan_sessions_gym_created_by_fk
      FOREIGN KEY (gym_id, created_by) REFERENCES users(gym_id, user_id);
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_scan_sessions_gym_device_status ON scan_sessions(gym_id, device_id, status, expires_at DESC);
CREATE INDEX IF NOT EXISTS idx_scan_sessions_gym_target ON scan_sessions(gym_id, target_type, target_id);
ALTER TABLE scan_sessions ALTER COLUMN gym_id SET DEFAULT public.app_gym_id();

DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['scan_sessions'] LOOP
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

GRANT USAGE, SELECT ON SEQUENCE scan_sessions_scan_session_id_seq TO gym_app;