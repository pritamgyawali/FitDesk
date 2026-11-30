import bcrypt from 'bcryptjs';
import 'dotenv/config';
import { pool } from './pool.js';

const ROLES = [
  ['owner', 'Full control of the gym account', 30],
  ['receptionist', 'Front desk: members, check-ins, payments', 20],
  ['trainer', 'Trains assigned members', 10],
];

const PERMISSIONS = [
  ['members.read', 'View members'],
  ['members.write', 'Create and edit members'],
  ['plans.manage', 'Manage membership plans'],
  ['memberships.manage', 'Sell, pause and renew memberships'],
  ['payments.record', 'Record payments'],
  ['attendance.manage', 'Check members in and out'],
  ['classes.manage', 'Manage classes and bookings'],
  ['equipment.manage', 'Manage equipment and maintenance'],
  ['users.manage', 'Manage gym user accounts'],
  ['reports.view', 'View reports and analytics'],
  ['payroll.manage', 'Manage staff compensation and salary payments'],
  ['expenses.manage', 'Manage gym expenses'],
];

const ROLE_PERMISSIONS = {
  owner: PERMISSIONS.map(([code]) => code),
  receptionist: ['members.read', 'members.write', 'memberships.manage', 'payments.record', 'attendance.manage', 'classes.manage', 'equipment.manage', 'expenses.manage'],
  trainer: ['members.read', 'attendance.manage', 'classes.manage'],
};

async function ensureGym(client, { name, slug }) {
  const existing = await client.query('SELECT gym_id FROM gyms WHERE slug = $1', [slug]);
  if (existing.rows.length > 0) return existing.rows[0].gym_id;
  const created = await client.query(
    'INSERT INTO gyms (name, slug) VALUES ($1, $2) RETURNING gym_id',
    [name, slug]
  );
  return created.rows[0].gym_id;
}

async function seed() {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const gymName = process.env.SEED_GYM_NAME ?? 'Default Gym';
    const gymSlug = process.env.SEED_GYM_SLUG ?? 'default';
    const gymId = await ensureGym(client, { name: gymName, slug: gymSlug });
    await client.query("SELECT set_config('app.current_gym_id', $1, true)", [String(gymId)]);

    for (const [name, description, authorityLevel] of ROLES) {
      await client.query(
        `INSERT INTO user_roles (role_name, description, authority_level)
         SELECT $1::varchar, $2, $3::int
         WHERE NOT EXISTS (SELECT 1 FROM user_roles WHERE role_name = $1)`,
        [name, description, authorityLevel]
      );
      await client.query(
        `UPDATE user_roles SET description = $2, authority_level = $3 WHERE role_name = $1`,
        [name, description, authorityLevel]
      );
    }

    for (const [code, description] of PERMISSIONS) {
      await client.query(
        `INSERT INTO permissions (code, description) VALUES ($1, $2)
         ON CONFLICT (code) DO NOTHING`,
        [code, description]
      );
    }

    for (const [roleName, codes] of Object.entries(ROLE_PERMISSIONS)) {
      for (const code of codes) {
        await client.query(
          `INSERT INTO role_permissions (role_id, permission_id)
           SELECT r.role_id, p.permission_id FROM user_roles r, permissions p
           WHERE r.role_name = $1 AND p.code = $2
           ON CONFLICT DO NOTHING`,
          [roleName, code]
        );
      }
    }

    const email = (process.env.SEED_OWNER_EMAIL ?? 'admin@gym.local').toLowerCase();
    const password = process.env.SEED_OWNER_PASSWORD ?? 'ChangeMe123!';
    const hash = await bcrypt.hash(password, 12);
    const mustChangePassword = process.env.SEED_OWNER_MUST_CHANGE_PASSWORD !== 'false';

    const res = await client.query(
      `INSERT INTO users (gym_id, name, email, password_hash, role_id, must_change_password)
       SELECT $1, 'Owner', $2, $3, role_id, $4 FROM user_roles WHERE role_name = 'owner'
       ON CONFLICT (email) DO NOTHING RETURNING user_id`,
      [gymId, email, hash, mustChangePassword]
    );

    if (res.rowCount > 0) {
      if (process.env.NODE_ENV === 'production') {
        console.log(`[seed] owner account created: ${email} (password set from SEED_OWNER_PASSWORD env; not printed)`);
      } else {
        console.log(`[seed] owner account created: ${email} / ${password}`);
      }
      console.log(`[seed] gym: ${gymName} (${gymSlug})`);
      console.log('[seed] owner must change password on first login');
    } else {
      console.log(`[seed] owner account already exists (${email})`);
    }

    await client.query('COMMIT');
    console.log('[seed] done');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
    await pool.end();
  }
}

seed().catch((err) => {
  console.error(err);
  process.exit(1);
});