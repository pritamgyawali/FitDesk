-- 009_device_enrollments.sql
-- Enrollment sessions for linking RFID/fingerprint credentials to members via a device.

CREATE TABLE IF NOT EXISTS device_enrollments (
  enrollment_id SERIAL PRIMARY KEY,
  gym_id INT NOT NULL REFERENCES gyms(gym_id),
  device_id INT NOT NULL,
  member_id INT,
  type VARCHAR(20) NOT NULL CHECK (type IN ('rfid', 'fingerprint')),
  status VARCHAR(20) NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'captured', 'conflict', 'failed', 'expired', 'cancelled', 'applied')),
  credential VARCHAR(128),
  slot_id INT,
  flags JSONB NOT NULL DEFAULT '{}'::jsonb,
  conflict_member_id INT,
  created_by INT,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  expires_at TIMESTAMP NOT NULL
);

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'device_enrollments_gym_device_fk') THEN
    ALTER TABLE device_enrollments
      ADD CONSTRAINT device_enrollments_gym_device_fk
      FOREIGN KEY (gym_id, device_id) REFERENCES devices(gym_id, device_id) ON DELETE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'device_enrollments_gym_member_fk') THEN
    ALTER TABLE device_enrollments
      ADD CONSTRAINT device_enrollments_gym_member_fk
      FOREIGN KEY (gym_id, member_id) REFERENCES members(gym_id, member_id) ON DELETE SET NULL;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'device_enrollments_gym_conflict_member_fk') THEN
    ALTER TABLE device_enrollments
      ADD CONSTRAINT device_enrollments_gym_conflict_member_fk
      FOREIGN KEY (gym_id, conflict_member_id) REFERENCES members(gym_id, member_id) ON DELETE SET NULL;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'device_enrollments_gym_created_by_fk') THEN
    ALTER TABLE device_enrollments
      ADD CONSTRAINT device_enrollments_gym_created_by_fk
      FOREIGN KEY (gym_id, created_by) REFERENCES users(gym_id, user_id) ON DELETE SET NULL;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_device_enrollments_gym_device_status
  ON device_enrollments(gym_id, device_id, status, expires_at DESC);
CREATE INDEX IF NOT EXISTS idx_device_enrollments_gym_member
  ON device_enrollments(gym_id, member_id, created_at DESC);

-- One active (pending/captured/conflict) session per device.
CREATE UNIQUE INDEX IF NOT EXISTS idx_device_enrollments_active_device
  ON device_enrollments(device_id)
  WHERE status IN ('pending', 'captured', 'conflict');

ALTER TABLE device_enrollments ALTER COLUMN gym_id SET DEFAULT public.app_gym_id();

-- Device command queue (e.g. DELETE_SLOT when enrollment abandoned).
CREATE TABLE IF NOT EXISTS device_commands (
  command_id SERIAL PRIMARY KEY,
  gym_id INT NOT NULL REFERENCES gyms(gym_id),
  device_id INT NOT NULL,
  type VARCHAR(40) NOT NULL,
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  status VARCHAR(20) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'ack', 'failed')),
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  acked_at TIMESTAMP
);

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'device_commands_gym_device_fk') THEN
    ALTER TABLE device_commands
      ADD CONSTRAINT device_commands_gym_device_fk
      FOREIGN KEY (gym_id, device_id) REFERENCES devices(gym_id, device_id) ON DELETE CASCADE;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_device_commands_device_status ON device_commands(device_id, status, command_id);
ALTER TABLE device_commands ALTER COLUMN gym_id SET DEFAULT public.app_gym_id();

-- RLS / grants
DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['device_enrollments', 'device_commands'] LOOP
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

GRANT USAGE, SELECT ON SEQUENCE device_enrollments_enrollment_id_seq TO gym_app;
GRANT USAGE, SELECT ON SEQUENCE device_commands_command_id_seq TO gym_app;
