import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import 'dotenv/config';
import { pool } from './pool.js';

function arg(name, fallback = undefined) {
  const idx = process.argv.indexOf(`--${name}`);
  if (idx === -1) return fallback;
  return process.argv[idx + 1] ?? fallback;
}

async function main() {
  const name = (arg('name') ?? '').trim();
  const email = (arg('email') ?? '').trim().toLowerCase();
  const type = (arg('type') ?? 'platform').trim().toLowerCase();
  const franchiseSlug = (arg('franchise-slug') ?? '').trim().toLowerCase();
  const password = arg('password') ?? crypto.randomBytes(12).toString('base64url');
  if (!name || !email || !['platform', 'franchise'].includes(type)) {
    console.error('Usage: node src/db/create-admin.js --name "Admin" --email a@b.com --type platform|franchise [--franchise-slug slug] [--password ...]');
    process.exit(1);
  }
  if (type === 'franchise' && !franchiseSlug) throw new Error('franchise admin requires --franchise-slug');
  if (type === 'platform' && franchiseSlug) throw new Error('platform admin cannot have --franchise-slug');

  const exists = await pool.query('SELECT public.email_exists_anywhere($1) AS exists', [email]);
  if (exists.rows[0]?.exists) throw new Error('Email already exists in users or admins');

  let franchiseId = null;
  if (type === 'franchise') {
    const f = await pool.query('SELECT franchise_id FROM franchises WHERE slug = $1', [franchiseSlug]);
    if (!f.rows[0]) throw new Error('Franchise not found');
    franchiseId = f.rows[0].franchise_id;
  }

  const hash = await bcrypt.hash(password, 12);
  const { rows } = await pool.query(
    `INSERT INTO admins (name, email, password_hash, admin_type, franchise_id, is_active, must_change_password, twofa_enabled)
     VALUES ($1,$2,$3,$4,$5,true,true,false)
     RETURNING admin_id, name, email, admin_type, franchise_id`,
    [name, email, hash, type, franchiseId]
  );
  console.log('[create-admin] created', rows[0]);
  console.log('  temp password:', password);
  console.log('  Admin must change password and set up 2FA on first login.');
  await pool.end();
}

main().catch((err) => { console.error('[create-admin] failed:', err.message); process.exit(1); });