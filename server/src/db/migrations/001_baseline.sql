CREATE TABLE IF NOT EXISTS user_roles (
  role_id SERIAL PRIMARY KEY,
  role_name VARCHAR NOT NULL,
  description TEXT
);

CREATE TABLE IF NOT EXISTS users (
  user_id SERIAL PRIMARY KEY,
  role_id INT REFERENCES user_roles(role_id),
  name VARCHAR NOT NULL,
  email VARCHAR UNIQUE NOT NULL,
  phone VARCHAR,
  password_hash VARCHAR NOT NULL,
  twofa_secret VARCHAR,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  is_active BOOLEAN DEFAULT TRUE
);

CREATE TABLE IF NOT EXISTS permissions (
  permission_id SERIAL PRIMARY KEY,
  code VARCHAR UNIQUE NOT NULL,
  description TEXT
);

CREATE TABLE IF NOT EXISTS role_permissions (
  role_id INT REFERENCES user_roles(role_id),
  permission_id INT REFERENCES permissions(permission_id),
  PRIMARY KEY (role_id, permission_id)
);

CREATE TABLE IF NOT EXISTS login_history (
  login_id SERIAL PRIMARY KEY,
  user_id INT REFERENCES users(user_id),
  ip_address VARCHAR,
  device VARCHAR,
  timestamp TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  success BOOLEAN
);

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

CREATE TABLE IF NOT EXISTS membership_plans (
  plan_id SERIAL PRIMARY KEY,
  name VARCHAR NOT NULL,
  price DECIMAL NOT NULL,
  duration_days INT NOT NULL
);

CREATE TABLE IF NOT EXISTS members (
  member_id SERIAL PRIMARY KEY,
  user_id INT REFERENCES users(user_id),
  plan_id INT REFERENCES membership_plans(plan_id),
  full_name VARCHAR NOT NULL,
  email VARCHAR NOT NULL,
  phone VARCHAR,
  gender VARCHAR,
  dob DATE,
  join_date DATE DEFAULT CURRENT_DATE,
  emergency_contact VARCHAR,
  is_active BOOLEAN DEFAULT TRUE
);

CREATE TABLE IF NOT EXISTS trainers (
  trainer_id SERIAL PRIMARY KEY,
  user_id INT REFERENCES users(user_id),
  full_name VARCHAR NOT NULL,
  specialty VARCHAR,
  certification VARCHAR,
  phone VARCHAR,
  email VARCHAR,
  is_active BOOLEAN DEFAULT TRUE
);

CREATE TABLE IF NOT EXISTS memberships (
  membership_id SERIAL PRIMARY KEY,
  member_id INT REFERENCES members(member_id),
  plan_id INT REFERENCES membership_plans(plan_id),
  start_date DATE NOT NULL,
  expiry_date DATE NOT NULL,
  is_paused BOOLEAN DEFAULT FALSE,
  paused_days INT DEFAULT 0
);

CREATE TABLE IF NOT EXISTS trainer_member (
  trainer_id INT REFERENCES trainers(trainer_id),
  member_id INT REFERENCES members(member_id),
  start_date DATE NOT NULL,
  end_date DATE,
  primary_trainer BOOLEAN DEFAULT FALSE,
  notes TEXT,
  PRIMARY KEY (trainer_id, member_id)
);

CREATE TABLE IF NOT EXISTS workout_programs (
  program_id SERIAL PRIMARY KEY,
  name VARCHAR NOT NULL,
  description TEXT,
  level VARCHAR,
  duration_weeks INT NOT NULL,
  created_by INT REFERENCES trainers(trainer_id)
);

CREATE TABLE IF NOT EXISTS assigned_workouts (
  member_id INT REFERENCES members(member_id),
  program_id INT REFERENCES workout_programs(program_id),
  assigned_date DATE NOT NULL,
  status VARCHAR NOT NULL,
  PRIMARY KEY (member_id, program_id)
);

CREATE TABLE IF NOT EXISTS classes (
  class_id SERIAL PRIMARY KEY,
  name VARCHAR NOT NULL,
  description TEXT,
  capacity INT NOT NULL,
  room VARCHAR,
  start_datetime TIMESTAMP NOT NULL,
  end_datetime TIMESTAMP NOT NULL,
  trainer_id INT REFERENCES trainers(trainer_id),
  status VARCHAR NOT NULL
);

CREATE TABLE IF NOT EXISTS class_bookings (
  class_id INT REFERENCES classes(class_id),
  member_id INT REFERENCES members(member_id),
  booked_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  check_in_time TIMESTAMP,
  status VARCHAR NOT NULL,
  PRIMARY KEY (class_id, member_id)
);

CREATE TABLE IF NOT EXISTS attendance (
  attendance_id SERIAL PRIMARY KEY,
  member_id INT REFERENCES members(member_id),
  date DATE NOT NULL,
  check_in TIME,
  check_out TIME,
  source VARCHAR NOT NULL
);

CREATE TABLE IF NOT EXISTS equipment (
  equipment_id SERIAL PRIMARY KEY,
  name VARCHAR NOT NULL,
  category VARCHAR,
  vendor VARCHAR,
  purchase_date DATE,
  warranty_expiry DATE,
  status VARCHAR NOT NULL,
  location VARCHAR
);

CREATE TABLE IF NOT EXISTS equipment_maintenance_logs (
  log_id SERIAL PRIMARY KEY,
  equipment_id INT REFERENCES equipment(equipment_id),
  maintenance_date DATE NOT NULL,
  type VARCHAR NOT NULL,
  details TEXT,
  performed_by VARCHAR,
  cost DECIMAL
);

CREATE TABLE IF NOT EXISTS payments (
  payment_id SERIAL PRIMARY KEY,
  member_id INT REFERENCES members(member_id),
  amount DECIMAL NOT NULL,
  date DATE NOT NULL,
  method VARCHAR NOT NULL,
  reference_code VARCHAR,
  received_by INT REFERENCES users(user_id)
);

CREATE TABLE IF NOT EXISTS invoices (
  invoice_id SERIAL PRIMARY KEY,
  member_id INT REFERENCES members(member_id),
  payment_id INT REFERENCES payments(payment_id),
  issue_date DATE NOT NULL,
  due_date DATE NOT NULL,
  subtotal DECIMAL NOT NULL,
  tax DECIMAL NOT NULL,
  discount DECIMAL NOT NULL,
  total DECIMAL NOT NULL,
  status VARCHAR NOT NULL,
  notes TEXT
);

CREATE TABLE IF NOT EXISTS member_progress (
  progress_id SERIAL PRIMARY KEY,
  member_id INT REFERENCES members(member_id),
  date DATE NOT NULL,
  weight_kg DECIMAL,
  body_fat_pct DECIMAL,
  bmi DECIMAL,
  chest_cm DECIMAL,
  waist_cm DECIMAL,
  hip_cm DECIMAL,
  notes TEXT
);

CREATE TABLE IF NOT EXISTS analytics_attendance (
  analytics_id SERIAL PRIMARY KEY,
  period VARCHAR NOT NULL,
  total_attendance INT NOT NULL,
  unique_members INT NOT NULL,
  avg_visits_per_member DECIMAL,
  generated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS analytics_revenue (
  analytics_id SERIAL PRIMARY KEY,
  period VARCHAR NOT NULL,
  total_revenue DECIMAL NOT NULL,
  total_invoices INT NOT NULL,
  avg_invoice_value DECIMAL,
  generated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_members_email ON members(email);
CREATE INDEX IF NOT EXISTS idx_attendance_member_date ON attendance(member_id, date);
CREATE INDEX IF NOT EXISTS idx_payments_member_date ON payments(member_id, date);
CREATE INDEX IF NOT EXISTS idx_classes_start_time ON classes(start_datetime);
