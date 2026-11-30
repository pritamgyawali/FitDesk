import bcrypt from 'bcryptjs';
import { pool } from '../db/pool.js';
import { allowedActionsForActor } from '../config/permissions.js';

export async function findUserByEmail(email) {
  const normalizedEmail = email.toLowerCase().trim();
  const { rows } = await pool.query('SELECT * FROM public.login_lookup($1)', [normalizedEmail]);
  return rows[0] ?? null;
}

export async function getUserById(id) {
  const { rows } = await pool.query(
    `SELECT u.user_id, u.gym_id, u.name, u.email, u.phone, u.role_id, r.role_name, u.created_at, u.must_change_password
     FROM users u JOIN user_roles r ON r.role_id = u.role_id
     WHERE u.user_id = $1 AND u.is_active = true`,
    [id]
  );
  const user = rows[0];
  if (!user) return null;
  const permRes = await pool.query(
    `SELECT p.code FROM role_permissions rp JOIN permissions p ON p.permission_id = rp.permission_id WHERE rp.role_id = $1`,
    [user.role_id]
  );
  const { role_id, ...rest } = user;
  const permissions = permRes.rows.map((r) => r.code);
  const allowedActions = allowedActionsForActor({ type: 'gym', role: user.role_name });
  return { ...rest, permissions, allowedActions };
}

export async function verifyPassword(user, password) {
  return bcrypt.compare(password, user.password_hash);
}

export async function recordLogin({ userId, ip, device, success }) {
  if (!userId) {
    await pool.query(
      `INSERT INTO login_history (gym_id, user_id, ip_address, device, success)
       VALUES (NULL, NULL, $1, $2, $3)`,
      [ip ?? null, device ?? null, Boolean(success)]
    );
    return;
  }
  await pool.query('SELECT public.record_login($1, $2, $3, $4)', [
    userId,
    ip ?? null,
    device ?? null,
    Boolean(success),
  ]);
}

export async function changePassword(userId, { currentPassword, newPassword }) {
  const { rows } = await pool.query(
    'SELECT password_hash FROM users WHERE user_id = $1 AND is_active = true',
    [userId]
  );
  const user = rows[0];
  if (!user) return { ok: false, reason: 'not_found' };

  const valid = await bcrypt.compare(currentPassword, user.password_hash);
  if (!valid) return { ok: false, reason: 'invalid_current' };

  const passwordHash = await bcrypt.hash(newPassword, 12);
  await pool.query(
    'UPDATE users SET password_hash = $2, must_change_password = false WHERE user_id = $1',
    [userId, passwordHash]
  );
  return { ok: true };
}