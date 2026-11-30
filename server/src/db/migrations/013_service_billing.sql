-- 013_service_billing.sql
-- Platform service/maintenance billing (gyms/franchises pay platform operator)
-- Separate from member payments. All money NUMERIC(12,2) NPR. Dates are DATE in Asia/Kathmandu business logic.

CREATE TABLE IF NOT EXISTS billing_accounts (
  account_id SERIAL PRIMARY KEY,
  franchise_id INT NULL UNIQUE REFERENCES franchises(franchise_id) ON DELETE CASCADE,
  gym_id INT NULL UNIQUE REFERENCES gyms(gym_id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT billing_accounts_one_owner CHECK (
    (franchise_id IS NOT NULL AND gym_id IS NULL) OR
    (franchise_id IS NULL AND gym_id IS NOT NULL)
  )
);

CREATE TABLE IF NOT EXISTS service_subscriptions (
  account_id INT PRIMARY KEY REFERENCES billing_accounts(account_id) ON DELETE CASCADE,
  paid_until DATE NOT NULL,
  grace_days INT NOT NULL DEFAULT 7 CHECK (grace_days >= 0),
  billing_period VARCHAR(20) NOT NULL DEFAULT 'monthly' CHECK (billing_period IN ('monthly','quarterly','yearly')),
  custom_fee NUMERIC(12,2) NULL CHECK (custom_fee IS NULL OR custom_fee >= 0),
  custom_fee_reason TEXT NULL,
  discount_percent NUMERIC(5,2) NOT NULL DEFAULT 0 CHECK (discount_percent >= 0 AND discount_percent <= 100),
  trial_until DATE NULL,
  flag_snoozed_until DATE NULL,
  flag_snooze_reason TEXT NULL,
  flag_snoozed_by_admin_id INT NULL REFERENCES admins(admin_id),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS service_config (
  id INT PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  due_soon_days INT NOT NULL DEFAULT 7 CHECK (due_soon_days >= 0),
  auto_suspend_after_days INT NULL CHECK (auto_suspend_after_days IS NULL OR auto_suspend_after_days >= 0),
  max_snooze_days INT NOT NULL DEFAULT 30 CHECK (max_snooze_days > 0),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);
INSERT INTO service_config (id) VALUES (1) ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS pricing_configs (
  config_id SERIAL PRIMARY KEY,
  effective_from DATE NOT NULL DEFAULT CURRENT_DATE,
  created_by_admin_id INT NULL REFERENCES admins(admin_id),
  base_fee_per_outlet NUMERIC(12,2) NOT NULL DEFAULT 0,
  included_devices_per_outlet INT NOT NULL DEFAULT 0,
  per_extra_device_fee NUMERIC(12,2) NOT NULL DEFAULT 0,
  included_gb NUMERIC(12,2) NOT NULL DEFAULT 0,
  per_extra_gb_fee NUMERIC(12,2) NOT NULL DEFAULT 0,
  per_extra_outlet_fee NUMERIC(12,2) NOT NULL DEFAULT 0,
  period_discounts JSONB NOT NULL DEFAULT '{"monthly":0,"quarterly":0,"yearly":0}'::jsonb,
  tax_percent NUMERIC(5,2) NOT NULL DEFAULT 0,
  min_fee NUMERIC(12,2) NOT NULL DEFAULT 0,
  rounding_step NUMERIC(12,2) NOT NULL DEFAULT 0.01,
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- Seed placeholder pricing row with obviously fake numbers. EDIT ME before production use.
INSERT INTO pricing_configs (
  effective_from, base_fee_per_outlet, included_devices_per_outlet, per_extra_device_fee,
  included_gb, per_extra_gb_fee, per_extra_outlet_fee, period_discounts, tax_percent, min_fee, rounding_step, notes
)
SELECT CURRENT_DATE, 999.00, 1, 111.00, 1.00, 11.00, 555.00,
       '{"monthly":0,"quarterly":5,"yearly":10}'::jsonb, 13.00, 999.00, 1.00,
       'EDIT ME: placeholder fake pricing. Replace with real service pricing before production.'
WHERE NOT EXISTS (SELECT 1 FROM pricing_configs);

CREATE TABLE IF NOT EXISTS usage_snapshots (
  snapshot_id SERIAL PRIMARY KEY,
  account_id INT NOT NULL REFERENCES billing_accounts(account_id) ON DELETE CASCADE,
  taken_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  outlets INT NOT NULL DEFAULT 0,
  devices INT NOT NULL DEFAULT 0,
  data_bytes BIGINT NOT NULL DEFAULT 0,
  members INT NOT NULL DEFAULT 0,
  attendance_rows INT NOT NULL DEFAULT 0,
  estimation_method TEXT NOT NULL DEFAULT 'pg_stats_avg_width_times_row_count'
);
CREATE INDEX IF NOT EXISTS idx_usage_snapshots_account_taken ON usage_snapshots(account_id, taken_at DESC);

CREATE TABLE IF NOT EXISTS service_invoices (
  invoice_id SERIAL PRIMARY KEY,
  account_id INT NOT NULL REFERENCES billing_accounts(account_id) ON DELETE CASCADE,
  period_start DATE NOT NULL,
  period_end DATE NOT NULL,
  issue_date DATE NOT NULL DEFAULT CURRENT_DATE,
  due_date DATE NOT NULL,
  line_items JSONB NOT NULL DEFAULT '[]'::jsonb,
  subtotal NUMERIC(12,2) NOT NULL DEFAULT 0,
  discount NUMERIC(12,2) NOT NULL DEFAULT 0,
  tax NUMERIC(12,2) NOT NULL DEFAULT 0,
  total NUMERIC(12,2) NOT NULL DEFAULT 0,
  status VARCHAR(20) NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','issued','paid','void')),
  pricing_config_id INT NULL REFERENCES pricing_configs(config_id),
  usage_snapshot_id INT NULL REFERENCES usage_snapshots(snapshot_id),
  created_by_admin_id INT NULL REFERENCES admins(admin_id),
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_service_invoices_account ON service_invoices(account_id, created_at DESC);

CREATE TABLE IF NOT EXISTS service_payments (
  payment_id SERIAL PRIMARY KEY,
  account_id INT NOT NULL REFERENCES billing_accounts(account_id) ON DELETE CASCADE,
  invoice_id INT NULL REFERENCES service_invoices(invoice_id) ON DELETE SET NULL,
  amount NUMERIC(12,2) NOT NULL CHECK (amount > 0),
  method VARCHAR(30) NOT NULL CHECK (method IN ('cash','bank_transfer','cheque','esewa','khalti','other')),
  provider VARCHAR(30) NULL,
  provider_txn_id VARCHAR(120) NULL,
  reference_code VARCHAR(120) NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'completed' CHECK (status IN ('pending','completed','failed','void')),
  paid_on DATE NOT NULL DEFAULT CURRENT_DATE,
  recorded_by_admin_id INT NULL REFERENCES admins(admin_id),
  voided_at TIMESTAMPTZ NULL,
  void_reason TEXT NULL,
  voided_by_admin_id INT NULL REFERENCES admins(admin_id),
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_service_payments_account ON service_payments(account_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_service_payments_invoice ON service_payments(invoice_id);
CREATE UNIQUE INDEX IF NOT EXISTS uq_service_payments_reference ON service_payments(method, reference_code) WHERE reference_code IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_service_payments_provider_txn ON service_payments(provider, provider_txn_id) WHERE provider IS NOT NULL AND provider_txn_id IS NOT NULL;

-- Backfill billing accounts for existing franchises and independent gyms
INSERT INTO billing_accounts (franchise_id)
SELECT f.franchise_id FROM franchises f
WHERE NOT EXISTS (SELECT 1 FROM billing_accounts ba WHERE ba.franchise_id = f.franchise_id)
ON CONFLICT DO NOTHING;

INSERT INTO billing_accounts (gym_id)
SELECT g.gym_id FROM gyms g
WHERE g.franchise_id IS NULL
  AND NOT EXISTS (SELECT 1 FROM billing_accounts ba WHERE ba.gym_id = g.gym_id)
ON CONFLICT DO NOTHING;

-- Backfill subscriptions: give existing accounts a 30-day trial from today if missing
INSERT INTO service_subscriptions (account_id, paid_until, trial_until, billing_period)
SELECT ba.account_id, (CURRENT_DATE + INTERVAL '30 days')::date, (CURRENT_DATE + INTERVAL '30 days')::date, 'monthly'
FROM billing_accounts ba
WHERE NOT EXISTS (SELECT 1 FROM service_subscriptions ss WHERE ss.account_id = ba.account_id)
ON CONFLICT (account_id) DO NOTHING;

-- Security: gym_app must not access billing tables
REVOKE ALL ON billing_accounts, service_subscriptions, service_config, pricing_configs, usage_snapshots, service_invoices, service_payments FROM gym_app;
REVOKE ALL ON SEQUENCE billing_accounts_account_id_seq, pricing_configs_config_id_seq, usage_snapshots_snapshot_id_seq, service_invoices_invoice_id_seq, service_payments_payment_id_seq FROM gym_app;

ALTER TABLE billing_accounts ENABLE ROW LEVEL SECURITY; ALTER TABLE billing_accounts FORCE ROW LEVEL SECURITY;
ALTER TABLE service_subscriptions ENABLE ROW LEVEL SECURITY; ALTER TABLE service_subscriptions FORCE ROW LEVEL SECURITY;
ALTER TABLE service_config ENABLE ROW LEVEL SECURITY; ALTER TABLE service_config FORCE ROW LEVEL SECURITY;
ALTER TABLE pricing_configs ENABLE ROW LEVEL SECURITY; ALTER TABLE pricing_configs FORCE ROW LEVEL SECURITY;
ALTER TABLE usage_snapshots ENABLE ROW LEVEL SECURITY; ALTER TABLE usage_snapshots FORCE ROW LEVEL SECURITY;
ALTER TABLE service_invoices ENABLE ROW LEVEL SECURITY; ALTER TABLE service_invoices FORCE ROW LEVEL SECURITY;
ALTER TABLE service_payments ENABLE ROW LEVEL SECURITY; ALTER TABLE service_payments FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS billing_accounts_deny_gym_app ON billing_accounts;
CREATE POLICY billing_accounts_deny_gym_app ON billing_accounts FOR ALL TO gym_app USING (false) WITH CHECK (false);
DROP POLICY IF EXISTS service_subscriptions_deny_gym_app ON service_subscriptions;
CREATE POLICY service_subscriptions_deny_gym_app ON service_subscriptions FOR ALL TO gym_app USING (false) WITH CHECK (false);
DROP POLICY IF EXISTS service_config_deny_gym_app ON service_config;
CREATE POLICY service_config_deny_gym_app ON service_config FOR ALL TO gym_app USING (false) WITH CHECK (false);
DROP POLICY IF EXISTS pricing_configs_deny_gym_app ON pricing_configs;
CREATE POLICY pricing_configs_deny_gym_app ON pricing_configs FOR ALL TO gym_app USING (false) WITH CHECK (false);
DROP POLICY IF EXISTS usage_snapshots_deny_gym_app ON usage_snapshots;
CREATE POLICY usage_snapshots_deny_gym_app ON usage_snapshots FOR ALL TO gym_app USING (false) WITH CHECK (false);
DROP POLICY IF EXISTS service_invoices_deny_gym_app ON service_invoices;
CREATE POLICY service_invoices_deny_gym_app ON service_invoices FOR ALL TO gym_app USING (false) WITH CHECK (false);
DROP POLICY IF EXISTS service_payments_deny_gym_app ON service_payments;
CREATE POLICY service_payments_deny_gym_app ON service_payments FOR ALL TO gym_app USING (false) WITH CHECK (false);