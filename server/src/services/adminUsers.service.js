import bcrypt from 'bcryptjs';
import crypto from 'node:crypto';
import { pool, withTransaction } from '../db/pool.js';
import HttpError from '../utils/httpError.js';
import { writeAuditLog } from '../utils/audit.js';
import { assertCanManageTarget, assertRoleAssignable } from '../utils/roleAuthority.js';

async function assertEmailAvailable(email, excludeUserId = null) {
  const { rows } = await pool.query('SELECT public.email_exists_anywhere($1) AS exists', [email.toLowerCase().trim()]);
  if (!rows[0]?.exists) return;
  if (excludeUserId) {
    const own = await pool.query('SELECT user_id FROM users WHERE user_id = $1 AND lower(email) = lower($2)', [excludeUserId, email]);
    if (own.rows.length > 0) return;
  }
  throw new HttpError(409, 'Email is already in use');
}

async function countActiveOwners(client = pool) {
  const { rows } = await client.query(
    `SELECT COUNT(*)::int AS count
     FROM users u
     JOIN user_roles r ON r.role_id = u.role_id
     WHERE r.role_name = 'owner' AND u.is_active = true`
  );
  return rows[0]?.count ?? 0;
}

function toGymTarget(row, gymId = null, franchiseId = null) {
  return { type: 'gym', role: row.role_name, gymId: gymId ?? row.gym_id ?? null, franchiseId };
}

export async function listUsers() {
  const { rows } = await pool.query(
    `SELECT u.user_id, u.name, u.email, u.phone, u.is_active, u.must_change_password, u.created_at, r.role_name
     FROM users u
     JOIN user_roles r ON r.role_id = u.role_id
     ORDER BY u.user_id DESC`
  );
  return rows;
}

export async function createUser(data, actor) {
  const actorCtx = actor?.type ? actor : { type: 'admin', adminType: 'platform', id: actor, franchiseId: null };
  assertRoleAssignable(actorCtx, data.role);
  await assertEmailAvailable(data.email);
  const role = await pool.query('SELECT role_id, role_name FROM user_roles WHERE role_name = $1', [data.role]);
  if (role.rows.length === 0) throw new HttpError(422, 'Invalid role');
  const tempPassword = data.password ?? crypto.randomBytes(9).toString('base64url');
  const passwordHash = await bcrypt.hash(tempPassword, 12);
  const { rows } = await pool.query(
    `INSERT INTO users (name, email, phone, role_id, password_hash, must_change_password, is_active)
     VALUES ($1,$2,$3,$4,$5,true,true)
     RETURNING user_id, name, email, phone, is_active, must_change_password, created_at`,
    [data.name.trim(), data.email.toLowerCase().trim(), data.phone ?? null, role.rows[0].role_id, passwordHash]
  );
  const user = { ...rows[0], role_name: role.rows[0].role_name };
  await writeAuditLog({ adminId: actorCtx.id, tableName: 'users', recordPk: user.user_id, action: 'admin_create', newValue: { name: user.name, email: user.email, role: user.role_name } });
  return { user, tempPassword: data.password ? undefined : tempPassword };
}

export async function updateUser(userId, data, actor) {
  const actorCtx = actor?.type ? actor : { type: 'admin', adminType: 'platform', id: actor, franchiseId: null };
  return withTransaction(async (client) => {
    const existing = await client.query(
      `SELECT u.user_id, u.name, u.email, u.phone, u.is_active, u.role_id, u.gym_id, r.role_name
       FROM users u JOIN user_roles r ON r.role_id = u.role_id
       WHERE u.user_id = $1 FOR UPDATE`,
      [userId]
    );
    if (existing.rows.length === 0) throw new HttpError(404, 'User not found');
    const before = existing.rows[0];
    assertCanManageTarget({ actor: actorCtx, target: toGymTarget(before), action: 'edit' });
    if (data.role) assertRoleAssignable(actorCtx, data.role);

    let roleId = before.role_id;
    let roleName = before.role_name;
    if (data.role) {
      const role = await client.query('SELECT role_id, role_name FROM user_roles WHERE role_name = $1', [data.role]);
      if (role.rows.length === 0) throw new HttpError(422, 'Invalid role');
      roleId = role.rows[0].role_id;
      roleName = role.rows[0].role_name;
    }

    const nextIsActive = data.isActive ?? before.is_active;
    const demotingOrDeactivatingOwner = before.role_name === 'owner' && (roleName !== 'owner' || nextIsActive === false);
    if (demotingOrDeactivatingOwner) {
      const activeOwners = await countActiveOwners(client);
      if (activeOwners <= 1) throw new HttpError(409, 'A gym must always keep at least one active owner');
    }

    if (data.email && data.email.toLowerCase().trim() !== before.email.toLowerCase()) {
      await assertEmailAvailable(data.email, userId);
    }

    const tokenBump = data.isActive === false && before.is_active === true ? ', token_version = token_version + 1' : '';
    const { rows } = await client.query(
      `UPDATE users
       SET name = COALESCE($2, name),
           email = COALESCE($3, email),
           phone = COALESCE($4, phone),
           role_id = $5,
           is_active = $6
           ${tokenBump}
       WHERE user_id = $1
       RETURNING user_id, name, email, phone, is_active, must_change_password, created_at`,
      [userId, data.name ?? null, data.email ? data.email.toLowerCase().trim() : null, data.phone ?? null, roleId, nextIsActive]
    );

    const after = { ...rows[0], role_name: roleName };
    await writeAuditLog({ adminId: actorCtx.id, tableName: 'users', recordPk: userId, action: 'admin_update', oldValue: before, newValue: after }, client);
    return after;
  });
}

export async function resetUserPassword(userId, actor) {
  const actorCtx = actor?.type ? actor : { type: 'admin', adminType: 'platform', id: actor, franchiseId: null };
  const { rows } = await pool.query(
    `SELECT u.user_id, u.gym_id, r.role_name, u.is_active
     FROM users u JOIN user_roles r ON r.role_id = u.role_id
     WHERE u.user_id = $1`,
    [userId]
  );
  if (rows.length === 0) throw new HttpError(404, 'User not found');
  assertCanManageTarget({ actor: actorCtx, target: toGymTarget(rows[0]), action: 'reset password for' });
  const tempPassword = crypto.randomBytes(9).toString('base64url');
  const passwordHash = await bcrypt.hash(tempPassword, 12);
  await pool.query(
    `UPDATE users SET password_hash = $2, must_change_password = true, token_version = token_version + 1 WHERE user_id = $1`,
    [userId, passwordHash]
  );
  await writeAuditLog({ adminId: actorCtx.id, tableName: 'users', recordPk: userId, action: 'admin_reset_password', newValue: { must_change_password: true, token_version_bumped: true } });
  return { tempPassword };
}

export async function reactivateUser(userId, actor) {
  const actorCtx = actor?.type ? actor : { type: 'admin', adminType: 'platform', id: actor, franchiseId: null };
  const { rows } = await pool.query(
    `SELECT u.user_id, u.gym_id, r.role_name, u.is_active
     FROM users u JOIN user_roles r ON r.role_id = u.role_id WHERE u.user_id=$1`,
    [userId]
  );
  if (rows.length === 0) throw new HttpError(404, 'User not found');
  assertCanManageTarget({ actor: actorCtx, target: toGymTarget(rows[0]), action: 'reactivate' });
  await pool.query('UPDATE users SET is_active = true WHERE user_id = $1 AND is_active = false', [userId]);
  await writeAuditLog({ adminId: actorCtx.id, tableName: 'users', recordPk: userId, action: 'admin_reactivate', newValue: { is_active: true } });
  const after = await pool.query(`SELECT u.user_id, u.name, u.email, u.phone, u.is_active, u.must_change_password, u.created_at, r.role_name FROM users u JOIN user_roles r ON r.role_id=u.role_id WHERE u.user_id=$1`, [userId]);
  return after.rows[0];
}
