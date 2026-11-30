import { pool, withTransaction } from '../db/pool.js';
import HttpError from '../utils/httpError.js';
import { writeAuditLog } from '../utils/audit.js';

const STATUS_EXPR = `
  CASE WHEN ms.cancelled_at IS NOT NULL THEN 'cancelled'
       WHEN ms.is_paused THEN 'paused'
       WHEN ms.expiry_date >= CURRENT_DATE THEN 'active'
       ELSE 'expired' END`;

export async function listMemberships({ memberId, status, expiringWithinDays, page = 1, limit = 20 }) {
  const conditions = ['1=1'];
  const params = [];

  if (memberId) {
    params.push(memberId);
    conditions.push(`ms.member_id = $${params.length}`);
  }
  if (status) {
    params.push(status);
    conditions.push(`${STATUS_EXPR} = $${params.length}`);
  }
  if (expiringWithinDays) {
    params.push(expiringWithinDays);
    conditions.push(`ms.cancelled_at IS NULL AND ms.is_paused = false AND ms.expiry_date >= CURRENT_DATE AND ms.expiry_date <= CURRENT_DATE + ($${params.length}::int * INTERVAL '1 day')`);
  }
  const where = conditions.join(' AND ');

  const [dataRes, countRes] = await Promise.all([
    pool.query(
      `SELECT ms.membership_id, ms.member_id, ms.plan_id, ms.start_date, ms.expiry_date,
              ms.is_paused, ms.paused_days, ${STATUS_EXPR} AS status,
              trim(m.full_name) AS member_name, p.name AS plan_name, p.price AS plan_price
       FROM memberships ms
       JOIN members m ON m.member_id = ms.member_id
       JOIN membership_plans p ON p.plan_id = ms.plan_id
       WHERE ${where}
       ORDER BY ms.expiry_date DESC
       LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
      [...params, limit, (page - 1) * limit]
    ),
    pool.query(
      `SELECT COUNT(*)::int AS total FROM memberships ms WHERE ${where}`,
      params
    ),
  ]);

  return { memberships: dataRes.rows, total: countRes.rows[0].total, page, limit };
}

export async function createMembership({ memberId, planId, startDate }) {
  return withTransaction(async (client) => {
    const planRes = await client.query(
      `SELECT plan_id, price, duration_days FROM membership_plans WHERE plan_id = $1 FOR UPDATE`,
      [planId]
    );
    if (planRes.rows.length === 0) throw new HttpError(404, 'Plan not found');

    const memberRes = await client.query(
      `SELECT member_id FROM members WHERE member_id = $1 AND is_active = true`,
      [memberId]
    );
    if (memberRes.rows.length === 0) throw new HttpError(404, 'Member not found or inactive');

    const start = startDate ?? new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kathmandu' });
    const endRes = await client.query('SELECT ($1::date + ($2::int - 1)) AS expiry_date', [
      start,
      planRes.rows[0].duration_days,
    ]);

    const { rows } = await client.query(
      `INSERT INTO memberships (member_id, plan_id, start_date, expiry_date)
       VALUES ($1, $2, $3, $4) RETURNING *`,
      [memberId, planId, start, endRes.rows[0].expiry_date]
    );

    await client.query('UPDATE members SET plan_id = $1 WHERE member_id = $2', [planId, memberId]);
    return rows[0];
  });
}

export async function pauseMembership(membershipId, actorId) {
  const { rowCount, rows } = await pool.query(
    `UPDATE memberships SET is_paused = true, paused_from = CURRENT_DATE
     WHERE membership_id = $1 AND is_paused = false AND expiry_date >= CURRENT_DATE AND cancelled_at IS NULL
     RETURNING *`,
    [membershipId]
  );
  const membership = rowCount > 0 ? rows[0] : null;
  if (membership) {
    await writeAuditLog({ userId: actorId, tableName: 'memberships', recordPk: membershipId, action: 'pause', newValue: { membership_id: membershipId } });
  }
  return membership;
}

export async function resumeMembership(membershipId, actorId) {
  return withTransaction(async (client) => {
    const { rows } = await client.query(
      `SELECT membership_id, is_paused, paused_from, expiry_date, cancelled_at FROM memberships
       WHERE membership_id = $1 FOR UPDATE`,
      [membershipId]
    );
    if (rows.length === 0) throw new HttpError(404, 'Membership not found');

    const ms = rows[0];
    if (ms.cancelled_at) throw new HttpError(409, 'Membership is cancelled');
    if (!ms.is_paused || !ms.paused_from) throw new HttpError(409, 'Membership is not paused');

    const daysRes = await client.query(
      'SELECT GREATEST((CURRENT_DATE - $1::date), 0)::int AS days',
      [ms.paused_from]
    );
    const pauseDays = daysRes.rows[0].days;

    const updated = await client.query(
      `UPDATE memberships
       SET is_paused = false,
           paused_from = NULL,
           paused_days = COALESCE(paused_days, 0) + $2,
           expiry_date = expiry_date + $2
       WHERE membership_id = $1 RETURNING *`,
      [membershipId, pauseDays]
    );

    await writeAuditLog({ userId: actorId, tableName: 'memberships', recordPk: membershipId, action: 'resume', newValue: { pauseDays } }, client);
    return updated.rows[0];
  });
}

export async function cancelMembership(membershipId, { actorId, reason } = {}) {
  const { rows, rowCount } = await pool.query(
    `UPDATE memberships
     SET cancelled_at = CURRENT_TIMESTAMP, cancel_reason = $2, cancelled_by = $3, is_paused = false, paused_from = NULL
     WHERE membership_id = $1 AND cancelled_at IS NULL
     RETURNING *`,
    [membershipId, reason ?? null, actorId ?? null]
  );
  if (rowCount === 0) return null;
  await writeAuditLog({
    userId: actorId,
    tableName: 'memberships',
    recordPk: membershipId,
    action: 'cancel',
    newValue: { reason: reason ?? null },
  });
  return rows[0];
}
