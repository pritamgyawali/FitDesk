import bcrypt from 'bcryptjs';
import 'dotenv/config';
import { pool } from './pool.js';

function arg(name, fallback = undefined) {
  const idx = process.argv.indexOf(`--${name}`);
  if (idx === -1) return fallback;
  return process.argv[idx + 1] ?? fallback;
}

async function main() {
  const name = arg('name', process.env.GYM_NAME);
  const slug = arg('slug', process.env.GYM_SLUG);
  const ownerEmail = (arg('email', process.env.GYM_OWNER_EMAIL) ?? '').toLowerCase().trim();
  const ownerPassword = arg('password', process.env.GYM_OWNER_PASSWORD);
  const ownerName = arg('owner-name', process.env.GYM_OWNER_NAME ?? 'Owner');

  if (!name || !slug) {
    console.error('Usage: node src/db/create-gym.js --name "Gym Name" --slug gym-slug --email owner@example.com --password "StrongPassword123" [--owner-name "Owner Name"]');
    process.exit(1);
  }
  if (!ownerEmail || !ownerPassword) {
    console.error('Owner email and password are required');
    process.exit(1);
  }
  if (ownerPassword.length < 8) {
    console.error('Owner password must be at least 8 characters');
    process.exit(1);
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const gymRes = await client.query(
      `INSERT INTO gyms (name, slug)
       VALUES ($1, $2)
       ON CONFLICT (slug) DO UPDATE SET name = EXCLUDED.name
       RETURNING gym_id, name, slug`,
      [name.trim(), slug.trim().toLowerCase()]
    );
    const gym = gymRes.rows[0];
    await client.query("SELECT set_config('app.current_gym_id', $1, true)", [String(gym.gym_id)]);

    const roleRes = await client.query("SELECT role_id FROM user_roles WHERE role_name = 'owner'");
    if (roleRes.rows.length === 0) throw new Error('owner role missing; run migrations and seed first');

    const existing = await client.query('SELECT user_id FROM users WHERE lower(email) = $1', [ownerEmail]);
    if (existing.rows.length > 0) {
      throw new Error(`User with email ${ownerEmail} already exists`);
    }

    const passwordHash = await bcrypt.hash(ownerPassword, 12);
    const userRes = await client.query(
      `INSERT INTO users (gym_id, name, email, password_hash, role_id, must_change_password)
       VALUES ($1, $2, $3, $4, $5, true)
       RETURNING user_id, email`,
      [gym.gym_id, ownerName.trim(), ownerEmail, passwordHash, roleRes.rows[0].role_id]
    );

    await client.query('COMMIT');
    console.log(`[create-gym] gym created/updated: ${gym.name} (${gym.slug}, id=${gym.gym_id})`);
    console.log(`[create-gym] owner created: ${userRes.rows[0].email} (must change password on first login)`);
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
    await pool.end();
  }
}

main().catch((err) => {
  console.error('[create-gym] failed:', err.message);
  process.exit(1);
});