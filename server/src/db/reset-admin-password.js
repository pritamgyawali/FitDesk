import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import 'dotenv/config';
import { pool } from './pool.js';

function arg(name) { const i = process.argv.indexOf(`--${name}`); return i === -1 ? undefined : process.argv[i + 1]; }

async function main() {
  const email = (arg('email') ?? '').trim().toLowerCase();
  const password = arg('password') ?? crypto.randomBytes(12).toString('base64url');
  if (!email) {
    console.error('Usage: node src/db/reset-admin-password.js --email admin@example.com [--password ...]');
    process.exit(1);
  }
  const hash = await bcrypt.hash(password, 12);
  const { rows } = await pool.query(
    `UPDATE admins SET password_hash=$2, must_change_password=true, token_version=token_version+1
     WHERE lower(email)=lower($1) RETURNING admin_id, email`,
    [email, hash]
  );
  if (rows.length === 0) throw new Error('Admin not found');
  console.log('[reset-admin-password] ok', rows[0]);
  console.log('  temp password:', password);
  await pool.end();
}

main().catch((err) => { console.error('[reset-admin-password] failed:', err.message); process.exit(1); });