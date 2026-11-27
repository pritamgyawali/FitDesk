-- 005_payroll_expenses.sql
-- Adds staff compensation, salary payments, expenses, and equipment service scheduling.
-- Follows the multi-tenant conventions from 004_multi_tenant.sql.

-- ---------------------------------------------------------------------
-- staff_compensation: base pay terms for staff/trainers (owner-managed)
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS staff_compensation (
  compensation_id SERIAL PRIMARY KEY,
  gym_id INT NOT NULL REFERENCES gyms(gym_id),
  user_id INT NOT NULL,
  base_salary DECIMAL(12,2) NOT NULL CHECK (base_salary >= 0),
  pay_frequency VARCHAR(20) NOT NULL CHECK (pay_frequency IN ('monthly', 'weekly', 'biweekly', 'daily', 'per_session')),
  effective_date DATE NOT NULL,
  end_date DATE,
  notes TEXT,
  created_by INT,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'staff_compensation_gym_user_fk'
  ) THEN
    ALTER TABLE staff_compensation
      ADD CONSTRAINT staff_compensation_gym_user_fk
      FOREIGN KEY (gym_id, user_id) REFERENCES users(gym_id, user_id);
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'staff_compensation_gym_created_by_fk'
  ) THEN
    ALTER TABLE staff_compensation
      ADD CONSTRAINT staff_compensation_gym_created_by_fk
      FOREIGN KEY (gym_id, created_by) REFERENCES users(gym_id, user_id);
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_staff_compensation_gym ON staff_compensation(gym_id);
CREATE INDEX IF NOT EXISTS idx_staff_compensation_gym_user ON staff_compensation(gym_id, user_id, effective_date DESC);

-- ---------------------------------------------------------------------
-- salary_payments: money going out to staff/trainers (owner-only access)
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS salary_payments (
  salary_payment_id SERIAL PRIMARY KEY,
  gym_id INT NOT NULL REFERENCES gyms(gym_id),
  user_id INT NOT NULL,
  compensation_id INT,
  period_start DATE,
  period_end DATE,
  amount DECIMAL(12,2) NOT NULL CHECK (amount > 0),
  payment_date DATE NOT NULL DEFAULT CURRENT_DATE,
  method VARCHAR(30) NOT NULL DEFAULT 'cash',
  reference_code VARCHAR(120),
  notes TEXT,
  paid_by INT,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'salary_payments_gym_user_fk'
  ) THEN
    ALTER TABLE salary_payments
      ADD CONSTRAINT salary_payments_gym_user_fk
      FOREIGN KEY (gym_id, user_id) REFERENCES users(gym_id, user_id);
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'salary_payments_gym_paid_by_fk'
  ) THEN
    ALTER TABLE salary_payments
      ADD CONSTRAINT salary_payments_gym_paid_by_fk
      FOREIGN KEY (gym_id, paid_by) REFERENCES users(gym_id, user_id);
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'salary_payments_gym_compensation_fk'
  ) THEN
    -- compensation_id is local PK; composite FK requires a unique (gym_id, compensation_id)
    IF NOT EXISTS (
      SELECT 1 FROM pg_constraint WHERE conname = 'staff_compensation_gym_compensation_uq'
    ) THEN
      ALTER TABLE staff_compensation
        ADD CONSTRAINT staff_compensation_gym_compensation_uq UNIQUE (gym_id, compensation_id);
    END IF;
    ALTER TABLE salary_payments
      ADD CONSTRAINT salary_payments_gym_compensation_fk
      FOREIGN KEY (gym_id, compensation_id) REFERENCES staff_compensation(gym_id, compensation_id);
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_salary_payments_gym ON salary_payments(gym_id);
CREATE INDEX IF NOT EXISTS idx_salary_payments_gym_user ON salary_payments(gym_id, user_id, payment_date DESC);
CREATE INDEX IF NOT EXISTS idx_salary_payments_gym_date ON salary_payments(gym_id, payment_date DESC);

-- ---------------------------------------------------------------------
-- expenses: money going out (rent, electricity, supplies, etc.)
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS expenses (
  expense_id SERIAL PRIMARY KEY,
  gym_id INT NOT NULL REFERENCES gyms(gym_id),
  category VARCHAR(60) NOT NULL,
  amount DECIMAL(12,2) NOT NULL CHECK (amount > 0),
  expense_date DATE NOT NULL DEFAULT CURRENT_DATE,
  vendor VARCHAR(120),
  notes TEXT,
  reference_code VARCHAR(120),
  created_by INT,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'expenses_gym_created_by_fk'
  ) THEN
    ALTER TABLE expenses
      ADD CONSTRAINT expenses_gym_created_by_fk
      FOREIGN KEY (gym_id, created_by) REFERENCES users(gym_id, user_id);
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_expenses_gym ON expenses(gym_id);
CREATE INDEX IF NOT EXISTS idx_expenses_gym_date ON expenses(gym_id, expense_date DESC);
CREATE INDEX IF NOT EXISTS idx_expenses_gym_category ON expenses(gym_id, category);

-- ---------------------------------------------------------------------
-- equipment maintenance scheduling
-- ---------------------------------------------------------------------
ALTER TABLE equipment ADD COLUMN IF NOT EXISTS next_service_due DATE;
CREATE INDEX IF NOT EXISTS idx_equipment_gym_next_service ON equipment(gym_id, next_service_due);

-- ---------------------------------------------------------------------
-- RLS / grants (tenant isolation; owner-only restriction enforced in app via permissions)
-- ---------------------------------------------------------------------
DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['staff_compensation', 'salary_payments', 'expenses'] LOOP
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

GRANT USAGE, SELECT ON SEQUENCE staff_compensation_compensation_id_seq TO gym_app;
GRANT USAGE, SELECT ON SEQUENCE salary_payments_salary_payment_id_seq TO gym_app;
GRANT USAGE, SELECT ON SEQUENCE expenses_expense_id_seq TO gym_app;