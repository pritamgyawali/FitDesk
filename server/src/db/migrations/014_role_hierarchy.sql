-- 014_role_hierarchy.sql
-- Role hierarchy: add authority_level, rename staff->receptionist, retire manager gym role.

BEGIN;

ALTER TABLE user_roles ADD COLUMN IF NOT EXISTS authority_level INT;

-- Normalize existing role names
UPDATE user_roles SET role_name = 'receptionist', description = 'Front desk: members, check-ins, payments'
WHERE role_name = 'staff';

-- Ensure receptionist role exists (in case staff didn't exist)
INSERT INTO user_roles (role_name, description, authority_level)
SELECT 'receptionist', 'Front desk: members, check-ins, payments', 20
WHERE NOT EXISTS (SELECT 1 FROM user_roles WHERE role_name = 'receptionist');

-- Convert manager users to receptionist before removing manager role
DO $$
DECLARE
  manager_id INT;
  receptionist_id INT;
  manager_count INT;
BEGIN
  SELECT role_id INTO manager_id FROM user_roles WHERE role_name = 'manager' LIMIT 1;
  SELECT role_id INTO receptionist_id FROM user_roles WHERE role_name = 'receptionist' LIMIT 1;
  IF manager_id IS NOT NULL AND receptionist_id IS NOT NULL THEN
    SELECT COUNT(*) INTO manager_count FROM users WHERE role_id = manager_id;
    RAISE NOTICE 'Manager users to migrate: %', manager_count;
    UPDATE users SET role_id = receptionist_id WHERE role_id = manager_id;
    DELETE FROM role_permissions WHERE role_id = manager_id;
    DELETE FROM user_roles WHERE role_id = manager_id;
  END IF;
END $$;

-- Set authority levels
UPDATE user_roles SET authority_level = 30 WHERE role_name = 'owner';
UPDATE user_roles SET authority_level = 20 WHERE role_name = 'receptionist';
UPDATE user_roles SET authority_level = 10 WHERE role_name = 'trainer';

-- Future-proof: any unknown gym role defaults below receptionist
UPDATE user_roles SET authority_level = COALESCE(authority_level, 0) WHERE authority_level IS NULL;

ALTER TABLE user_roles ALTER COLUMN authority_level SET NOT NULL;

COMMIT;
