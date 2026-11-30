-- 006_payroll_gym_defaults.sql
-- Fix: 005 created tenant tables without gym_id defaults. Relying on app_gym_id() default like other tenant tables.

ALTER TABLE staff_compensation ALTER COLUMN gym_id SET DEFAULT public.app_gym_id();
ALTER TABLE salary_payments ALTER COLUMN gym_id SET DEFAULT public.app_gym_id();
ALTER TABLE expenses ALTER COLUMN gym_id SET DEFAULT public.app_gym_id();

-- Ensure gym_app has sequence privileges (idempotent)
GRANT USAGE, SELECT ON SEQUENCE staff_compensation_compensation_id_seq TO gym_app;
GRANT USAGE, SELECT ON SEQUENCE salary_payments_salary_payment_id_seq TO gym_app;
GRANT USAGE, SELECT ON SEQUENCE expenses_expense_id_seq TO gym_app;