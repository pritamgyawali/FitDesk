import { pool } from '../db/pool.js';
import { writeAuditLog } from '../utils/audit.js';

export async function listPlans() {
  const { rows } = await pool.query(
    `SELECT plan_id, name, price, duration_days, is_active FROM membership_plans ORDER BY is_active DESC, duration_days ASC`
  );
  return rows;
}

export async function getPlan(planId) {
  const { rows } = await pool.query(`SELECT plan_id, name, price, duration_days, is_active FROM membership_plans WHERE plan_id = $1`, [planId]);
  return rows[0] ?? null;
}

export async function createPlan(data, actorId) {
  const { rows } = await pool.query(
    `INSERT INTO membership_plans (name, price, duration_days) VALUES ($1, $2, $3) RETURNING plan_id, name, price, duration_days, is_active`,
    [data.name.trim(), data.price, data.durationDays]
  );
  await writeAuditLog({ userId: actorId, tableName: 'membership_plans', recordPk: rows[0].plan_id, action: 'create', newValue: rows[0] });
  return rows[0];
}

export async function updatePlan(planId, data, actorId) {
  const before = await getPlan(planId);
  if (!before) return null;
  const fields = [];
  const params = [planId];
  const map = { name: 'name', price: 'price', durationDays: 'duration_days', isActive: 'is_active' };
  for (const [key, column] of Object.entries(map)) {
    if (data[key] !== undefined) {
      params.push(data[key]);
      fields.push(`${column} = $${params.length}`);
    }
  }
  if (fields.length === 0) return before;

  const { rows } = await pool.query(
    `UPDATE membership_plans SET ${fields.join(', ')} WHERE plan_id = $1 RETURNING plan_id, name, price, duration_days, is_active`,
    params
  );
  const after = rows[0] ?? null;
  if (after) await writeAuditLog({ userId: actorId, tableName: 'membership_plans', recordPk: planId, action: 'update', oldValue: before, newValue: after });
  return after;
}

export async function setPlanActive(planId, isActive, actorId) {
  const before = await getPlan(planId);
  if (!before) return null;
  const { rows } = await pool.query(
    `UPDATE membership_plans SET is_active = $2 WHERE plan_id = $1 RETURNING plan_id, name, price, duration_days, is_active`,
    [planId, Boolean(isActive)]
  );
  const after = rows[0] ?? null;
  if (after) await writeAuditLog({ userId: actorId, tableName: 'membership_plans', recordPk: planId, action: isActive ? 'reactivate' : 'deactivate', oldValue: before, newValue: after });
  return after;
}
