-- Invalidate sessions for users who may have been converted by 014 (manager->receptionist).
-- Safe to run once; bumps token_version for all receptionist users at migration time.
UPDATE users
SET token_version = token_version + 1
WHERE role_id = (SELECT role_id FROM user_roles WHERE role_name = 'receptionist')
  AND token_version = 0;
