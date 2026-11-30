-- =====================================================================
-- 003_multi_tenant.sql
-- Converts the single-gym schema to a shared multi-tenant schema.
--
-- Isolation is enforced in three layers:
--   1. gym_id on every tenant table (NOT NULL, defaults from session)
--   2. Composite foreign keys, so a row can only reference parents
--      in the SAME gym (blocks cross-gym links even if app code is buggy)
--   3. Row Level Security bound to a non-bypass role (gym_app)
--
-- Run as the migration owner (Supabase `postgres`). TAKE A BACKUP FIRST.
-- If your migration runner does not wrap files in a transaction,
-- add BEGIN; at the top and COMMIT; at the bottom.
-- Safe to re-run (idempotent).
-- =====================================================================


-- ---------------------------------------------------------------------
-- 0. Helpers and the restricted application role
-- ---------------------------------------------------------------------

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'gym_app') THEN
    CREATE ROLE gym_app NOLOGIN NOBYPASSRLS;
  END IF;
END $$;

GRANT gym_app TO current_user;          -- lets the app do SET LOCAL ROLE gym_app
GRANT USAGE ON SCHEMA public TO gym_app;

-- Current tenant, read from a transaction-local setting.
-- Returns NULL when unset, so every policy/default fails closed.
CREATE OR REPLACE FUNCTION public.app_gym_id() RETURNS int
LANGUAGE sql STABLE AS $$
  SELECT NULLIF(current_setting('app.current_gym_id', true), '')::int
$$;

-- List of tenant-scoped tables, reused by the blocks below.
CREATE OR REPLACE FUNCTION pg_temp.tenant_tables() RETURNS text[]
LANGUAGE sql IMMUTABLE AS $$
  SELECT ARRAY[
    'users','login_history','audit_logs',
    'membership_plans','members','trainers','memberships','trainer_member',
    'workout_programs','assigned_workouts','classes','class_bookings',
    'attendance','equipment','equipment_maintenance_logs',
    'payments','invoices','member_progress',
    'analytics_attendance','analytics_revenue'
  ]::text[]
$$;

-- user_roles, permissions, role_permissions stay GLOBAL (shared reference data).


-- ---------------------------------------------------------------------
-- 1. gyms table + default gym for all existing data
-- ---------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS gyms (
  gym_id     SERIAL PRIMARY KEY,
  name       VARCHAR NOT NULL,
  slug       VARCHAR UNIQUE NOT NULL,
  is_active  BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

INSERT INTO gyms (name, slug)
SELECT 'Default Gym', 'default'
WHERE NOT EXISTS (SELECT 1 FROM gyms);


-- ---------------------------------------------------------------------
-- 2. Add gym_id to every tenant table, backfill, lock down
--    (users is first in the list so login_history can backfill from it)
-- ---------------------------------------------------------------------

DO $$
DECLARE
  t           text;
  default_gym int := (SELECT MIN(gym_id) FROM gyms);
BEGIN
  FOREACH t IN ARRAY pg_temp.tenant_tables() LOOP
    EXECUTE format('ALTER TABLE %I ADD COLUMN IF NOT EXISTS gym_id INT', t);

    IF t = 'login_history' THEN
      -- failed logins for unknown emails have no user, so gym_id stays NULL there
      UPDATE login_history l SET gym_id = u.gym_id
      FROM users u
      WHERE l.user_id = u.user_id AND l.gym_id IS NULL;
    ELSE
      EXECUTE format('UPDATE %I SET gym_id = $1 WHERE gym_id IS NULL', t)
        USING default_gym;
      EXECUTE format('ALTER TABLE %I ALTER COLUMN gym_id SET NOT NULL', t);
    END IF;

    IF NOT EXISTS (
      SELECT 1 FROM pg_constraint
      WHERE conname = t || '_gym_fk' AND conrelid = to_regclass(t)
    ) THEN
      EXECUTE format(
        'ALTER TABLE %I ADD CONSTRAINT %I FOREIGN KEY (gym_id) REFERENCES gyms(gym_id)',
        t, t || '_gym_fk');
    END IF;

    -- New rows pick up the tenant from the session; no tenant set => NOT NULL error.
    EXECUTE format('ALTER TABLE %I ALTER COLUMN gym_id SET DEFAULT public.app_gym_id()', t);
    EXECUTE format('CREATE INDEX IF NOT EXISTS %I ON %I (gym_id)', 'idx_' || t || '_gym', t);
  END LOOP;
END $$;


-- ---------------------------------------------------------------------
-- 3. UNIQUE (gym_id, pk) on every referenced parent table
--    (required targets for the composite foreign keys)
-- ---------------------------------------------------------------------

DO $$
DECLARE r record;
BEGIN
  FOR r IN SELECT * FROM (VALUES
    ('users',            'user_id'),
    ('membership_plans', 'plan_id'),
    ('members',          'member_id'),
    ('trainers',         'trainer_id'),
    ('workout_programs', 'program_id'),
    ('classes',          'class_id'),
    ('equipment',        'equipment_id'),
    ('payments',         'payment_id')
  ) AS v(tbl, pk)
  LOOP
    IF NOT EXISTS (
      SELECT 1 FROM pg_constraint
      WHERE conname = r.tbl || '_gym_pk_uq' AND conrelid = to_regclass(r.tbl)
    ) THEN
      EXECUTE format('ALTER TABLE %I ADD CONSTRAINT %I UNIQUE (gym_id, %I)',
                     r.tbl, r.tbl || '_gym_pk_uq', r.pk);
    END IF;
  END LOOP;
END $$;


-- ---------------------------------------------------------------------
-- 4. Replace single-column FKs with composite (gym_id, fk) FKs
--    A child row can now only point at a parent in the same gym.
-- ---------------------------------------------------------------------

DO $$
DECLARE
  r          record;
  c          record;
  child_rel  regclass;
  parent_rel regclass;
BEGIN
  FOR r IN SELECT * FROM (VALUES
    ('members',                    'user_id',      'users',            'user_id'),
    ('members',                    'plan_id',      'membership_plans', 'plan_id'),
    ('trainers',                   'user_id',      'users',            'user_id'),
    ('memberships',                'member_id',    'members',          'member_id'),
    ('memberships',                'plan_id',      'membership_plans', 'plan_id'),
    ('trainer_member',             'trainer_id',   'trainers',         'trainer_id'),
    ('trainer_member',             'member_id',    'members',          'member_id'),
    ('workout_programs',           'created_by',   'trainers',         'trainer_id'),
    ('assigned_workouts',          'member_id',    'members',          'member_id'),
    ('assigned_workouts',          'program_id',   'workout_programs', 'program_id'),
    ('classes',                    'trainer_id',   'trainers',         'trainer_id'),
    ('class_bookings',             'class_id',     'classes',          'class_id'),
    ('class_bookings',             'member_id',    'members',          'member_id'),
    ('attendance',                 'member_id',    'members',          'member_id'),
    ('equipment_maintenance_logs', 'equipment_id', 'equipment',        'equipment_id'),
    ('payments',                   'member_id',    'members',          'member_id'),
    ('payments',                   'received_by',  'users',            'user_id'),
    ('invoices',                   'member_id',    'members',          'member_id'),
    ('invoices',                   'payment_id',   'payments',         'payment_id'),
    ('member_progress',            'member_id',    'members',          'member_id'),
    ('login_history',              'user_id',      'users',            'user_id'),
    ('audit_logs',                 'user_id',      'users',            'user_id')
  ) AS v(child, ccol, parent, pcol)
  LOOP
    child_rel  := to_regclass(r.child);
    parent_rel := to_regclass(r.parent);

    -- drop the old single-column FK (whatever its auto-generated name is)
    FOR c IN
      SELECT conname FROM pg_constraint
      WHERE contype = 'f'
        AND conrelid = child_rel
        AND confrelid = parent_rel
        AND conkey = ARRAY[(SELECT attnum FROM pg_attribute
                            WHERE attrelid = child_rel AND attname = r.ccol)]
    LOOP
      EXECUTE format('ALTER TABLE %s DROP CONSTRAINT %I', child_rel, c.conname);
    END LOOP;

    IF NOT EXISTS (
      SELECT 1 FROM pg_constraint
      WHERE conname = r.child || '_' || r.ccol || '_gym_fk' AND conrelid = child_rel
    ) THEN
      EXECUTE format(
        'ALTER TABLE %s ADD CONSTRAINT %I FOREIGN KEY (gym_id, %I) REFERENCES %s (gym_id, %I)',
        child_rel, r.child || '_' || r.ccol || '_gym_fk', r.ccol, parent_rel, r.pcol);
    END IF;
  END LOOP;
END $$;


-- ---------------------------------------------------------------------
-- 5. Make per-gym uniqueness per-gym, and add tenant-first indexes
-- ---------------------------------------------------------------------

-- Columns that 002_additive.sql adds. Included here so this file also works on a
-- database where 002 has not been applied (all IF NOT EXISTS, so harmless if it has).
-- If you run 002 AFTER this file, skip its global rfid unique index (see below).
ALTER TABLE members     ADD COLUMN IF NOT EXISTS rfid_card_uid VARCHAR;
ALTER TABLE memberships ADD COLUMN IF NOT EXISTS paused_from DATE;
ALTER TABLE payments    ADD COLUMN IF NOT EXISTS status VARCHAR NOT NULL DEFAULT 'completed';
ALTER TABLE payments    ADD COLUMN IF NOT EXISTS created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP;

-- RFID card UIDs: unique within a gym, not across the whole platform
DO $$
DECLARE i record;
BEGIN
  FOR i IN
    SELECT indexname FROM pg_indexes
    WHERE schemaname = 'public' AND tablename = 'members'
      AND indexdef ILIKE 'CREATE UNIQUE%'
      AND indexdef ILIKE '%rfid_card_uid%'
      AND indexname NOT LIKE '%gym%'
  LOOP
    EXECUTE format('DROP INDEX public.%I', i.indexname);
  END LOOP;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS uq_members_gym_rfid
  ON members (gym_id, rfid_card_uid) WHERE rfid_card_uid IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_members_gym_name       ON members (gym_id, full_name);
CREATE INDEX IF NOT EXISTS idx_members_gym_email      ON members (gym_id, email);
CREATE INDEX IF NOT EXISTS idx_attendance_gym_date    ON attendance (gym_id, date DESC);
CREATE INDEX IF NOT EXISTS idx_payments_gym_date      ON payments (gym_id, date DESC);
CREATE INDEX IF NOT EXISTS idx_memberships_gym_member ON memberships (gym_id, member_id, expiry_date DESC);
CREATE INDEX IF NOT EXISTS idx_classes_gym_start      ON classes (gym_id, start_datetime);

-- NOTE: users.email stays globally UNIQUE so login can resolve the gym from the email alone.


-- ---------------------------------------------------------------------
-- 6. Privileges + Row Level Security
-- ---------------------------------------------------------------------

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY pg_temp.tenant_tables() LOOP
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %I TO gym_app', t);

    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation ON %I', t);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %I AS PERMISSIVE FOR ALL TO gym_app
         USING (gym_id = public.app_gym_id())
         WITH CHECK (gym_id = public.app_gym_id())', t);
  END LOOP;
END $$;

GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO gym_app;

-- Append-only logs: the app can write audit rows but never edit or delete history.
REVOKE INSERT, UPDATE, DELETE ON login_history FROM gym_app;   -- written via record_login()
REVOKE UPDATE, DELETE ON audit_logs FROM gym_app;

-- gyms: an app session can only see its own gym row
GRANT SELECT ON gyms TO gym_app;
ALTER TABLE gyms ENABLE ROW LEVEL SECURITY;
ALTER TABLE gyms FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS gym_self ON gyms;
CREATE POLICY gym_self ON gyms FOR SELECT TO gym_app
  USING (gym_id = public.app_gym_id());

-- Global reference tables: read-only for the app
GRANT SELECT ON user_roles, permissions, role_permissions TO gym_app;
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['user_roles','permissions','role_permissions'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS read_all ON %I', t);
    EXECUTE format('CREATE POLICY read_all ON %I FOR SELECT TO gym_app USING (true)', t);
  END LOOP;
END $$;

-- Supabase: block the auto-generated REST API roles from touching these tables
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON ALL TABLES IN SCHEMA public FROM anon;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE ALL ON ALL TABLES IN SCHEMA public FROM authenticated;
  END IF;
END $$;


-- ---------------------------------------------------------------------
-- 7. Login helpers (the one place that must work BEFORE a tenant is known)
--    SECURITY DEFINER runs as the migration owner, which bypasses RLS.
-- ---------------------------------------------------------------------

DROP FUNCTION IF EXISTS public.login_lookup(text);
CREATE FUNCTION public.login_lookup(p_email text)
RETURNS TABLE (
  user_id int, gym_id int, role_id int, name varchar, email varchar,
  password_hash varchar, twofa_secret varchar, is_active boolean, role_name varchar,
  must_change_password boolean
)
LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  SELECT u.user_id, u.gym_id, u.role_id, u.name, u.email,
         u.password_hash, u.twofa_secret, u.is_active, r.role_name,
         COALESCE(u.must_change_password, false) AS must_change_password
  FROM users u
  JOIN user_roles r ON r.role_id = u.role_id
  JOIN gyms g       ON g.gym_id  = u.gym_id AND g.is_active
  WHERE u.email = p_email
$$;

CREATE OR REPLACE FUNCTION public.record_login(
  p_user_id int, p_ip text, p_device text, p_success boolean
) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  INSERT INTO login_history (gym_id, user_id, ip_address, device, success)
  VALUES ((SELECT gym_id FROM users WHERE user_id = p_user_id),
          p_user_id, p_ip, p_device, p_success)
$$;

REVOKE ALL ON FUNCTION public.login_lookup(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.record_login(int, text, text, boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.login_lookup(text) TO gym_app;
GRANT EXECUTE ON FUNCTION public.record_login(int, text, text, boolean) TO gym_app;


-- =====================================================================
-- VERIFY (run manually after migrating; each should behave as commented)
-- =====================================================================
--
-- INSERT INTO gyms (name, slug) VALUES ('Test Gym B', 'test-b');
--
-- BEGIN;
--   SET LOCAL ROLE gym_app;
--   SELECT set_config('app.current_gym_id', '1', true);
--   SELECT count(*) FROM members;            -- only gym 1 rows
--   INSERT INTO members (full_name, email, gym_id) VALUES ('x','x@x.com', 2);
--                                            -- ERROR: violates row-level security
-- ROLLBACK;
--
-- BEGIN;
--   SET LOCAL ROLE gym_app;                  -- no tenant set
--   SELECT count(*) FROM members;            -- 0 rows (fails closed)
-- ROLLBACK;
--
-- -- Cross-gym link blocked by composite FK (run as postgres, bypasses RLS):
-- INSERT INTO members (gym_id, full_name, email) VALUES (2, 'B member', 'b@b.com');
-- INSERT INTO memberships (gym_id, member_id, plan_id, start_date, expiry_date)
--   VALUES (1, (SELECT member_id FROM members WHERE gym_id = 2 LIMIT 1), 1, now(), now());
--                                            -- ERROR: violates foreign key constraint