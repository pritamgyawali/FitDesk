-- 012_franchises_admin_tiers.sql
-- Replaces admin_gyms model with franchise/platform admin tiers.

CREATE TABLE IF NOT EXISTS franchises (
  franchise_id SERIAL PRIMARY KEY,
  name VARCHAR(120) NOT NULL,
  slug VARCHAR(120) NOT NULL UNIQUE,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

ALTER TABLE gyms ADD COLUMN IF NOT EXISTS franchise_id INT REFERENCES franchises(franchise_id);
CREATE INDEX IF NOT EXISTS idx_gyms_franchise_id ON gyms(franchise_id);

-- Admins: add tier fields
ALTER TABLE admins ADD COLUMN IF NOT EXISTS admin_type VARCHAR(20) NOT NULL DEFAULT 'platform';
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'admins_admin_type_check') THEN
    ALTER TABLE admins ADD CONSTRAINT admins_admin_type_check CHECK (admin_type IN ('franchise', 'platform'));
  END IF;
END $$;
ALTER TABLE admins ADD COLUMN IF NOT EXISTS franchise_id INT REFERENCES franchises(franchise_id);
ALTER TABLE admins ADD COLUMN IF NOT EXISTS created_by_admin_id INT REFERENCES admins(admin_id);
ALTER TABLE admins ADD COLUMN IF NOT EXISTS last_login_at TIMESTAMPTZ;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'admins_franchise_scope_check') THEN
    ALTER TABLE admins ADD CONSTRAINT admins_franchise_scope_check
      CHECK (
        (admin_type = 'franchise' AND franchise_id IS NOT NULL)
        OR (admin_type = 'platform' AND franchise_id IS NULL)
      );
  END IF;
END $$;

-- Platform audit logs (cross-gym / platform actions). Not tenant-scoped.
CREATE TABLE IF NOT EXISTS platform_audit_logs (
  id SERIAL PRIMARY KEY,
  admin_id INT REFERENCES admins(admin_id),
  action VARCHAR(120) NOT NULL,
  target_type VARCHAR(80),
  target_id VARCHAR(120),
  details JSONB,
  ip TEXT,
  created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_platform_audit_logs_created_at ON platform_audit_logs(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_platform_audit_logs_admin ON platform_audit_logs(admin_id, created_at DESC);

-- gym_app must NOT read/write franchises, admins, platform_audit_logs
REVOKE ALL ON franchises FROM gym_app;
REVOKE ALL ON platform_audit_logs FROM gym_app;
REVOKE ALL ON SEQUENCE franchises_franchise_id_seq FROM gym_app;
REVOKE ALL ON SEQUENCE platform_audit_logs_id_seq FROM gym_app;

ALTER TABLE franchises ENABLE ROW LEVEL SECURITY;
ALTER TABLE franchises FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS franchises_deny_gym_app ON franchises;
CREATE POLICY franchises_deny_gym_app ON franchises FOR ALL TO gym_app USING (false) WITH CHECK (false);

ALTER TABLE platform_audit_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE platform_audit_logs FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS platform_audit_logs_deny_gym_app ON platform_audit_logs;
CREATE POLICY platform_audit_logs_deny_gym_app ON platform_audit_logs FOR ALL TO gym_app USING (false) WITH CHECK (false);

-- admin_gyms is obsolete in this model. Keep table if it exists but remove dependencies; drop it.
DROP FUNCTION IF EXISTS public.admin_has_gym(int, int);
DROP FUNCTION IF EXISTS public.admin_list_gyms(int);
DROP TABLE IF EXISTS admin_gyms;

-- Replace SECURITY DEFINER helpers

DROP FUNCTION IF EXISTS public.admin_login_lookup(text);
CREATE FUNCTION public.admin_login_lookup(p_email text)
RETURNS TABLE (
  admin_id int, name varchar, email varchar, password_hash varchar,
  twofa_secret varchar, twofa_enabled boolean, is_active boolean,
  must_change_password boolean, token_version int,
  admin_type varchar, franchise_id int
)
LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  SELECT a.admin_id, a.name, a.email, a.password_hash, a.twofa_secret, a.twofa_enabled,
         a.is_active, a.must_change_password, a.token_version, a.admin_type, a.franchise_id
  FROM admins a
  WHERE lower(a.email) = lower(p_email)
$$;

DROP FUNCTION IF EXISTS public.admin_get_by_id(int);
CREATE FUNCTION public.admin_get_by_id(p_admin_id int)
RETURNS TABLE (
  admin_id int, name varchar, email varchar, twofa_secret varchar, twofa_enabled boolean,
  is_active boolean, must_change_password boolean, token_version int,
  admin_type varchar, franchise_id int, last_login_at timestamptz
)
LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  SELECT a.admin_id, a.name, a.email, a.twofa_secret, a.twofa_enabled,
         a.is_active, a.must_change_password, a.token_version, a.admin_type, a.franchise_id, a.last_login_at
  FROM admins a
  WHERE a.admin_id = p_admin_id
$$;

-- Access resolution: evaluated from DB. Platform admin can access any active gym; franchise admin only gyms in their franchise.
DROP FUNCTION IF EXISTS public.resolve_gym_access(int, int);
CREATE FUNCTION public.resolve_gym_access(p_admin_id int, p_gym_id int)
RETURNS boolean
LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1
    FROM admins a
    JOIN gyms g ON g.gym_id = p_gym_id AND g.is_active = true
    WHERE a.admin_id = p_admin_id
      AND a.is_active = true
      AND (
        a.admin_type = 'platform'
        OR (a.admin_type = 'franchise' AND a.franchise_id IS NOT NULL AND g.franchise_id = a.franchise_id)
      )
  )
$$;

-- List gyms accessible to admin. Used for overview/switcher. No cross-gym data reads, just gym metadata.
DROP FUNCTION IF EXISTS public.admin_list_accessible_gyms(int);
CREATE FUNCTION public.admin_list_accessible_gyms(p_admin_id int)
RETURNS TABLE (gym_id int, name varchar, slug varchar, franchise_id int)
LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  SELECT g.gym_id, g.name, g.slug, g.franchise_id
  FROM admins a
  JOIN gyms g ON g.is_active = true
    AND (
      a.admin_type = 'platform'
      OR (a.admin_type = 'franchise' AND a.franchise_id IS NOT NULL AND g.franchise_id = a.franchise_id)
    )
  WHERE a.admin_id = p_admin_id AND a.is_active = true
  ORDER BY g.name ASC, g.gym_id ASC
$$;

REVOKE ALL ON FUNCTION public.admin_login_lookup(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.admin_get_by_id(int) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.resolve_gym_access(int, int) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.admin_list_accessible_gyms(int) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.admin_login_lookup(text) TO gym_app;
GRANT EXECUTE ON FUNCTION public.admin_get_by_id(int) TO gym_app;
GRANT EXECUTE ON FUNCTION public.resolve_gym_access(int, int) TO gym_app;
GRANT EXECUTE ON FUNCTION public.admin_list_accessible_gyms(int) TO gym_app;