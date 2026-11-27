import 'dotenv/config';
import { pool } from './pool.js';

function arg(name) { const i = process.argv.indexOf(`--${name}`); return i === -1 ? undefined : process.argv[i + 1]; }

async function main() {
  const email = (arg('email') ?? '').trim().toLowerCase();
  if (!email) { console.error('Usage: node src/db/deactivate-admin.js --email admin@example.com'); process.exit(1); }
  const target = await pool.query('SELECT admin_id, admin_type, is_active FROM admins WHERE lower(email)=lower($1)', [email]);
  if (target.rows.length === 0) throw new Error('Admin not found');
  if (target.rows[0].admin_type === 'platform' && target.rows[0].is_active) {
    const { rows: c } = await pool.query("SELECT COUNT(*)::int AS count FROM admins WHERE admin_type='platform' AND is_active=true");
    if ((c[0]?.count ?? 0) <= 1) throw new Error('Cannot deactivate the last active platform admin');
  }
  const { rows } = await pool.query(
    `UPDATE admins SET is_active = false, token_version = token_version + 1 WHERE lower(email)=lower($1) RETURNING admin_id, email, admin_type, is_active`,
    [email]
  );
  console.log('[deactivate-admin] ok', rows[0]);
  await pool.end();
}

main().catch((err) => { console.error('[deactivate-admin] failed:', err.message); process.exit(1); });