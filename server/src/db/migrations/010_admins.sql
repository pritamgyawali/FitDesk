-- 010_admins.sql
-- Franchise admin accounts (cross-gym) + device/admin audit support.

-- Users: token_version for session invalidation
ALTER TABLE users ADD COLUMN IF NOT EXISTS token_version INT NOT NULL DEFAULT 0;

-- Admin accounts are separate from single-gym users.
CREATE TABLE IF NOT EXISTS admins (
  admin_id SERIAL PRIMARY KEY,
  name VARCHAR(120) NOT NULL,
  email VARCHAR(255) NOT NULL UNIQUE,
  password_hash VARCHAR(255) NOT NULL,
  twofa_secret VARCHAR(255),
  twofa_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  must_change_password BOOLEAN NOT NULL DEFAULT TRUE,
  token_version INT NOT NULL DEFAULT 0,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS admin_gyms (
  admin_id INT NOT NULL REFERENCES admins(admin_id) ON DELETE CASCADE,
  gym_id INT NOT NULL REFERENCES gyms(gym_id) ON DELETE CASCADE,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (admin_id, gym_id)
);

CREATE INDEX IF NOT EXISTS idx_admin_gyms_gym ON admin_gyms(gym_id);

-- Audit logs: admin actions
ALTER TABLE audit_logs ADD COLUMN IF NOT EXISTS admin_id INT REFERENCES admins(admin_id);
CREATE INDEX IF NOT EXISTS idx_audit_logs_admin ON audit_logs(admin_id, timestamp DESC);

-- Devices: track admin creator (user FK cannot represent cross-gym admin)
ALTER TABLE devices ADD COLUMN IF NOT EXISTS created_by_admin_id INT REFERENCES admins(admin_id);

-- Admin tables contain password hashes/secrets: do NOT grant to gym_app.
REVOKE ALL ON admins FROM gym_app;
REVOKE ALL ON admin_gyms FROM gym_app;
REVOKE ALL ON SEQUENCE admins_admin_id_seq FROM gym_app;

-- RLS: enable and deny gym_app by default (no policies for gym_app).
ALTER TABLE admins ENABLE ROW LEVEL SECURITY;
ALTER TABLE admins FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS admins_deny_gym_app ON admins;
CREATE POLICY admins_deny_gym_app ON admins FOR ALL TO gym_app USING (false) WITH CHECK (false);

ALTER TABLE admin_gyms ENABLE ROW LEVEL SECURITY;
ALTER TABLE admin_gyms FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS admin_gyms_deny_gym_app ON admin_gyms;
CREATE POLICY admin_gyms_deny_gym_app ON admin_gyms FOR ALL TO gym_app USING (false) WITH CHECK (false);

-- SECURITY DEFINER helpers for admin auth/context (owner-only execution path; grant carefully)
DROP FUNCTION IF EXISTS public.admin_login_lookup(text);
CREATE FUNCTION public.admin_login_lookup(p_email text)
RETURNS TABLE (
  admin_id int, name varchar, email varchar, password_hash varchar,
  twofa_secret varchar, twofa_enabled boolean, is_active boolean,
  must_change_password boolean, token_version int
)
LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  SELECT a.admin_id, a.name, a.email, a.password_hash, a.twofa_secret, a.twofa_enabled,
         a.is_active, a.must_change_password, a.token_version
  FROM admins a
  WHERE lower(a.email) = lower(p_email)
$$;

DROP FUNCTION IF EXISTS public.admin_get_by_id(int);
CREATE FUNCTION public.admin_get_by_id(p_admin_id int)
RETURNS TABLE (
  admin_id int, name varchar, email varchar, twofa_secret varchar, twofa_enabled boolean,
  is_active boolean, must_change_password boolean, token_version int
)
LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  SELECT a.admin_id, a.name, a.email, a.twofa_secret, a.twofa_enabled,
         a.is_active, a.must_change_password, a.token_version
  FROM admins a
  WHERE a.admin_id = p_admin_id
$$;

DROP FUNCTION IF EXISTS public.admin_has_gym(int, int);
CREATE FUNCTION public.admin_has_gym(p_admin_id int, p_gym_id int)
RETURNS boolean
LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1
    FROM admin_gyms ag
    JOIN gyms g ON g.gym_id = ag.gym_id AND g.is_active = true
    JOIN admins a ON a.admin_id = ag.admin_id AND a.is_active = true
    WHERE ag.admin_id = p_admin_id AND ag.gym_id = p_gym_id
  )
$$;

DROP FUNCTION IF EXISTS public.admin_list_gyms(int);
CREATE FUNCTION public.admin_list_gyms(p_admin_id int)
RETURNS TABLE (gym_id int, name varchar, slug varchar)
LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  SELECT g.gym_id, g.name, g.slug
  FROM admin_gyms ag
  JOIN gyms g ON g.gym_id = ag.gym_id
  JOIN admins a ON a.admin_id = ag.admin_id AND a.is_active = true
  WHERE ag.admin_id = p_admin_id AND g.is_active = true
  ORDER BY g.name ASC, g.gym_id ASC
$$;

REVOKE ALL ON FUNCTION public.admin_login_lookup(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.admin_get_by_id(int) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.admin_has_gym(int, int) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.admin_list_gyms(int) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.admin_login_lookup(text) TO gym_app;
GRANT EXECUTE ON FUNCTION public.admin_get_by_id(int) TO gym_app;
GRANT EXECUTE ON FUNCTION public.admin_has_gym(int, int) TO gym_app;
GRANT EXECUTE ON FUNCTION public.admin_list_gyms(int) TO gym_app;

-- Helper for CLI/admin scripts running as owner: check email uniqueness across users+admins
DROP FUNCTION IF EXISTS public.email_exists_anywhere(text);
CREATE FUNCTION public.email_exists_anywhere(p_email text)
RETURNS boolean
LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (SELECT 1 FROM users WHERE lower(email) = lower(p_email))
      OR EXISTS (SELECT 1 FROM admins WHERE lower(email) = lower(p_email))
$$;
REVOKE ALL ON FUNCTION public.email_exists_anywhere(text) FROM PUBLIC;