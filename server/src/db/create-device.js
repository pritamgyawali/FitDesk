import crypto from 'node:crypto';
import 'dotenv/config';
import { pool } from './pool.js';

function arg(name, fallback = undefined) {
  const idx = process.argv.indexOf(`--${name}`);
  if (idx === -1) return fallback;
  return process.argv[idx + 1] ?? fallback;
}

function sha256Hex(value) {
  return crypto.createHash('sha256').update(value).digest('hex');
}

async function main() {
  const gymSlug = (arg('gym-slug', process.env.GYM_SLUG) ?? '').trim().toLowerCase();
  const name = (arg('name', process.env.DEVICE_NAME) ?? '').trim();

  if (!gymSlug || !name) {
    console.error('Usage: node src/db/create-device.js --gym-slug my-gym --name "Front Desk Scanner"');
    process.exit(1);
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const gymRes = await client.query('SELECT gym_id, name, slug, is_active FROM gyms WHERE slug = $1', [gymSlug]);
    if (gymRes.rows.length === 0) throw new Error(`Gym not found: ${gymSlug}`);
    const gym = gymRes.rows[0];
    if (!gym.is_active) throw new Error(`Gym is inactive: ${gymSlug}`);

    const secret = crypto.randomBytes(32).toString('hex');
    const secretHash = sha256Hex(secret);

    await client.query("SELECT set_config('app.current_gym_id', $1, true)", [String(gym.gym_id)]);
    const { rows } = await client.query(
      `INSERT INTO devices (gym_id, name, secret_hash, is_active)
       VALUES ($1, $2, $3, true)
       RETURNING device_id, name, is_active, created_at`,
      [gym.gym_id, name, secretHash]
    );

    await client.query('COMMIT');

    const device = rows[0];
    console.log('[create-device] device created');
    console.log(`  gym:    ${gym.name} (${gym.slug}, id=${gym.gym_id})`);
    console.log(`  device: ${device.name} (id=${device.device_id})`);
    console.log(`  secret: ${secret}`);
    console.log('Store this secret now. Only the SHA-256 hash is saved in the database.');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
    await pool.end();
  }
}

main().catch((err) => {
  console.error('[create-device] failed:', err.message);
  process.exit(1);
});