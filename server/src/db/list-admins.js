import 'dotenv/config';
import { pool } from './pool.js';

async function main() {
  const { rows } = await pool.query(
    `SELECT a.admin_id, a.name, a.email, a.admin_type, a.franchise_id, f.name AS franchise_name, a.is_active, a.must_change_password, a.twofa_enabled, a.last_login_at, a.created_at
     FROM admins a
     LEFT JOIN franchises f ON f.franchise_id = a.franchise_id
     ORDER BY a.admin_type, a.admin_id`
  );
  console.table(rows);
  await pool.end();
}

main().catch((err) => { console.error('[list-admins] failed:', err.message); process.exit(1); });