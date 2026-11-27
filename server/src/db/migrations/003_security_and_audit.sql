ALTER TABLE users ADD COLUMN IF NOT EXISTS must_change_password BOOLEAN NOT NULL DEFAULT FALSE;

CREATE TABLE IF NOT EXISTS audit_logs_write_check (
  id INT PRIMARY KEY DEFAULT 1
);
DROP TABLE IF EXISTS audit_logs_write_check;

-- Ensure audit_logs exists with expected shape (001 creates it; this is defensive)
CREATE TABLE IF NOT EXISTS audit_logs (
  audit_id SERIAL PRIMARY KEY,
  user_id INT REFERENCES users(user_id),
  table_name VARCHAR NOT NULL,
  record_pk VARCHAR NOT NULL,
  action VARCHAR NOT NULL,
  old_value TEXT,
  new_value TEXT,
  timestamp TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_audit_logs_table_record ON audit_logs(table_name, record_pk, timestamp DESC);
CREATE INDEX IF NOT EXISTS idx_audit_logs_user ON audit_logs(user_id, timestamp DESC);

-- Money integrity: membership cancellation instead of hard delete
ALTER TABLE memberships ADD COLUMN IF NOT EXISTS cancelled_at TIMESTAMP;
ALTER TABLE memberships ADD COLUMN IF NOT EXISTS cancel_reason TEXT;
ALTER TABLE memberships ADD COLUMN IF NOT EXISTS cancelled_by INT REFERENCES users(user_id);

-- Payment void/refund tracking
ALTER TABLE payments ADD COLUMN IF NOT EXISTS voided_at TIMESTAMP;
ALTER TABLE payments ADD COLUMN IF NOT EXISTS void_reason TEXT;
ALTER TABLE payments ADD COLUMN IF NOT EXISTS voided_by INT REFERENCES users(user_id);
ALTER TABLE payments ADD COLUMN IF NOT EXISTS refunded_amount DECIMAL NOT NULL DEFAULT 0;

-- Invoices: make generation easier
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS invoice_number VARCHAR;
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP;
CREATE UNIQUE INDEX IF NOT EXISTS idx_invoices_number ON invoices(invoice_number) WHERE invoice_number IS NOT NULL;