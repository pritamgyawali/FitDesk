import bcrypt from 'bcryptjs';
import { pool } from '../db/pool.js';
import { generateTotpSecret, verifyTotp, otpauthUrl } from '../utils/totp.js';
import { allowedActionsForActor } from '../config/permissions.js';

export async function findAdminByEmail(email) {
  const { rows } = await pool.query('SELECT * FROM public.admin_login_lookup($1)', [email.toLowerCase().trim()]);
  return rows[0] ?? null;
}

export async function getAdminById(id) {
  const { rows } = await pool.query('SELECT * FROM public.admin_get_by_id($1)', [id]);
  const a = rows[0];
  if (!a) return null;
  const gyms = await pool.query('SELECT * FROM public.admin_list_accessible_gyms($1)', [id]);
  const admin = {
    admin_id: a.admin_id,
    name: a.name,
    email: a.email,
    admin_type: a.admin_type,
    franchise_id: a.franchise_id ?? null,
    twofa_enabled: Boolean(a.twofa_enabled),
    must_change_password: Boolean(a.must_change_password),
    gyms: gyms.rows,
  };
  admin.allowedActions = allowedActionsForActor({ type: 'admin', adminType: admin.admin_type });
  return admin;
}

export async function verifyPassword(admin, password) {
  return bcrypt.compare(password, admin.password_hash);
}

export async function changeAdminPassword(adminId, { currentPassword, newPassword }) {
  const { rows } = await pool.query(
    'SELECT password_hash FROM admins WHERE admin_id = $1 AND is_active = true',
    [adminId]
  );
  const admin = rows[0];
  if (!admin) return { ok: false, reason: 'not_found' };
  const valid = await bcrypt.compare(currentPassword, admin.password_hash);
  if (!valid) return { ok: false, reason: 'invalid_current' };
  const passwordHash = await bcrypt.hash(newPassword, 12);
  await pool.query(
    'UPDATE admins SET password_hash = $2, must_change_password = false, token_version = token_version + 1 WHERE admin_id = $1',
    [adminId, passwordHash]
  );
  return { ok: true };
}

export async function setup2fa(adminId) {
  const { rows } = await pool.query('SELECT email, twofa_enabled FROM admins WHERE admin_id = $1 AND is_active = true', [adminId]);
  const admin = rows[0];
  if (!admin) return null;
  const secret = generateTotpSecret();
  await pool.query('UPDATE admins SET twofa_secret = $1 WHERE admin_id = $2', [secret, adminId]);
  return { secret, otpauthUrl: otpauthUrl({ secret, email: admin.email }) };
}

export async function enable2fa(adminId, token) {
  const { rows } = await pool.query('SELECT twofa_secret, twofa_enabled FROM admins WHERE admin_id = $1 AND is_active = true', [adminId]);
  const admin = rows[0];
  if (!admin?.twofa_secret) return { ok: false, reason: 'no_secret' };
  if (!verifyTotp(admin.twofa_secret, token)) return { ok: false, reason: 'invalid_token' };
  await pool.query('UPDATE admins SET twofa_enabled = true WHERE admin_id = $1', [adminId]);
  return { ok: true };
}