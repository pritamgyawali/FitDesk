import bcrypt from 'bcryptjs';
import { pool } from '../db/pool.js';
import HttpError from '../utils/httpError.js';
import { writeAuditLog } from '../utils/audit.js';
import { assertCanManageTarget, assertRoleAssignable } from '../utils/roleAuthority.js';

export async function listUsers() {
  const { rows } = await pool.query(
    `SELECT u.user_id, u.name, u.email, u.phone, r.role_name, u.is_active, u.created_at
     FROM users u JOIN user_roles r ON r.role_id = u.role_id
     ORDER BY u.user_id ASC`
  );
  return rows;
}

export async function getUser(userId) {
  const { rows } = await pool.query(
    `SELECT u.user_id, u.name, u.email, u.phone, r.role_name, u.is_active, u.created_at, u.gym_id
     FROM users u JOIN user_roles r ON r.role_id = u.role_id
     WHERE u.user_id = $1`,
    [userId]
  );
  return rows[0] ?? null;
}

async function countActiveOwners(client = pool) {
  const { rows } = await client.query(
    `SELECT COUNT(*)::int AS count FROM users u JOIN user_roles r ON r.role_id = u.role_id WHERE r.role_name = 'owner' AND u.is_active = true`
  );
  return rows[0]?.count ?? 0;
}

function toGymTarget(user) {
  return { type: 'gym', role: user.role_name, gymId: user.gym_id };
}

export async function createUser({ name, email, phone, role: roleName, password }, actor) {
  const actorCtx = actor?.type ? actor : { type: 'gym', role: 'owner', id: actor, gymId: null };
  assertRoleAssignable(actorCtx, roleName);
  const normalizedEmail = email.toLowerCase().trim();

  const roleRes = await pool.query('SELECT role_id FROM user_roles WHERE role_name = $1', [roleName]);
  if (roleRes.rows.length === 0) throw new HttpError(400, 'Invalid role');

  const existing = await pool.query('SELECT public.email_exists_anywhere($1) AS exists', [normalizedEmail]);
  if (existing.rows[0]?.exists) throw new HttpError(409, 'A user with this email already exists');

  const passwordHash = await bcrypt.hash(password, 12);
  const { rows } = await pool.query(
    `INSERT INTO users (name, email, phone, role_id, password_hash, must_change_password)
     VALUES ($1, $2, $3, $4, $5, true) RETURNING user_id`,
    [name.trim(), normalizedEmail, phone ?? null, roleRes.rows[0].role_id, passwordHash]
  );
  const user = await getUser(rows[0].user_id);
  await writeAuditLog({ userId: actorCtx.id, adminId: actorCtx.type === 'admin' ? actorCtx.id : undefined, tableName: 'users', recordPk: user.user_id, action: 'create', newValue: { name: user.name, email: user.email, role_name: user.role_name } });
  return user;
}

export async function updateUser(userId, data, actor) {
  const actorCtx = actor?.type ? actor : { type: 'gym', role: 'owner', id: actor, gymId: null };
  const before = await getUser(userId);
  if (!before) return null;
  assertCanManageTarget({ actor: actorCtx, target: toGymTarget(before), action: 'edit' });
  if (data.role) assertRoleAssignable(actorCtx, data.role);

  const nextRole = data.role ?? before.role_name;
  const nextIsActive = data.isActive ?? before.is_active;
  if (before.role_name === 'owner' && (nextRole !== 'owner' || nextIsActive === false)) {
    const activeOwners = await countActiveOwners();
    if (activeOwners <= 1) throw new HttpError(409, 'A gym must always keep at least one active owner');
  }
  const fields = [];
  const params = [userId];

  if (data.name !== undefined) { params.push(data.name); fields.push(`name = $${params.length}`); }
  if (data.phone !== undefined) { params.push(data.phone); fields.push(`phone = $${params.length}`); }
  if (data.role !== undefined) {
    const roleRes = await pool.query('SELECT role_id FROM user_roles WHERE role_name = $1', [data.role]);
    if (roleRes.rows.length === 0) throw new HttpError(400, 'Invalid role');
    params.push(roleRes.rows[0].role_id);
    fields.push(`role_id = $${params.length}`);
  }
  if (data.isActive !== undefined) {
    params.push(data.isActive);
    fields.push(`is_active = $${params.length}`);
    if (data.isActive === false) fields.push('token_version = token_version + 1');
  }

  if (data.password) {
    if (before.role_name === 'owner') {
      throw new HttpError(403, 'Owner password must be changed via /auth/change-password');
    }
    const passwordHash = await bcrypt.hash(data.password, 12);
    params.push(passwordHash);
    fields.push(`password_hash = $${params.length}`);
    fields.push('must_change_password = true');
    fields.push('token_version = token_version + 1');
  }

  if (fields.length === 0) return before;
  const { rowCount } = await pool.query(`UPDATE users SET ${fields.join(', ')} WHERE user_id = $1`, params);
  if (rowCount === 0) return null;
  const after = await getUser(userId);
  await writeAuditLog({ userId: actorCtx.type === 'gym' ? actorCtx.id : undefined, adminId: actorCtx.type === 'admin' ? actorCtx.id : undefined, tableName: 'users', recordPk: userId, action: 'update', oldValue: before, newValue: after });
  return after;
}

export async function deactivateUser(userId, actor) {
  const actorCtx = actor?.type ? actor : { type: 'gym', role: 'owner', id: actor, gymId: null };
  const target = await getUser(userId);
  if (!target) return false;
  if (actorCtx.type === 'gym' && Number(actorCtx.id) === Number(userId)) throw new HttpError(409, 'You cannot deactivate your own account');
  assertCanManageTarget({ actor: actorCtx, target: toGymTarget(target), action: 'deactivate' });
  if (target.role_name === 'owner' && target.is_active) {
    const activeOwners = await countActiveOwners();
    if (activeOwners <= 1) throw new HttpError(409, 'A gym must always keep at least one active owner');
  }
  const { rowCount } = await pool.query(
    'UPDATE users SET is_active = false, token_version = token_version + 1 WHERE user_id = $1 AND is_active = true',
    [userId]
  );
  if (rowCount > 0) {
    await writeAuditLog({ userId: actorCtx.type === 'gym' ? actorCtx.id : undefined, adminId: actorCtx.type === 'admin' ? actorCtx.id : undefined, tableName: 'users', recordPk: userId, action: 'deactivate', newValue: { is_active: false } });
  }
  return rowCount > 0;
}

export async function reactivateUser(userId, actor) {
  const actorCtx = actor?.type ? actor : { type: 'gym', role: 'owner', id: actor, gymId: null };
  const target = await getUser(userId);
  if (!target) return null;
  assertCanManageTarget({ actor: actorCtx, target: toGymTarget(target), action: 'reactivate' });
  const { rowCount } = await pool.query(
    'UPDATE users SET is_active = true WHERE user_id = $1 AND is_active = false',
    [userId]
  );
  if (rowCount > 0) {
    await writeAuditLog({ userId: actorCtx.type === 'gym' ? actorCtx.id : undefined, adminId: actorCtx.type === 'admin' ? actorCtx.id : undefined, tableName: 'users', recordPk: userId, action: 'reactivate', newValue: { is_active: true } });
  }
  return getUser(userId);
}
