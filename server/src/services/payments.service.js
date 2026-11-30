import { pool } from '../db/pool.js';
import HttpError from '../utils/httpError.js';
import { writeAuditLog } from '../utils/audit.js';

export async function listPayments({ memberId, method, page = 1, limit = 20 }) {
  const conditions = ['1=1'];
  const params = [];

  if (memberId) {
    params.push(memberId);
    conditions.push(`pm.member_id = $${params.length}`);
  }
  if (method) {
    params.push(method);
    conditions.push(`pm.method = $${params.length}`);
  }
  const where = conditions.join(' AND ');

  const [dataRes, countRes] = await Promise.all([
    pool.query(
      `SELECT pm.payment_id, pm.member_id, pm.amount, pm.date, pm.method, pm.reference_code,
              pm.status, pm.created_at, pm.voided_at, pm.void_reason, pm.refunded_amount,
              trim(m.full_name) AS member_name,
              trim(u.name) AS received_by_name
       FROM payments pm
       LEFT JOIN members m ON m.member_id = pm.member_id
       LEFT JOIN users u ON u.user_id = pm.received_by
       WHERE ${where}
       ORDER BY pm.payment_id DESC
       LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
      [...params, limit, (page - 1) * limit]
    ),
    pool.query(`SELECT COUNT(*)::int AS total FROM payments pm WHERE ${where}`, params),
  ]);

  return { payments: dataRes.rows, total: countRes.rows[0].total, page, limit };
}

export async function createPayment({ memberId, amount, method = 'cash', referenceCode, receivedBy }) {
  const { rows } = await pool.query(
    `INSERT INTO payments (member_id, amount, date, method, reference_code, status, received_by)
     VALUES ($1, $2, CURRENT_DATE, $3, $4, 'completed', $5)
     RETURNING payment_id, member_id, amount, date::text AS date, method, reference_code, status`,
    [memberId, amount, method, referenceCode ?? null, receivedBy ?? null]
  );
  const payment = rows[0];
  await writeAuditLog({ userId: receivedBy, tableName: 'payments', recordPk: payment.payment_id, action: 'create', newValue: payment });
  return payment;
}

export async function createPendingPayment({ memberId, amount, method, referenceCode }) {
  const { rows } = await pool.query(
    `INSERT INTO payments (member_id, amount, date, method, reference_code, status)
     VALUES ($1, $2, CURRENT_DATE, $3, $4, 'pending')
     RETURNING payment_id, amount, method, reference_code, status`,
    [memberId, amount, method, referenceCode ?? null]
  );
  return rows[0];
}

export async function completePayment(paymentId, { referenceCode } = {}) {
  const { rows } = await pool.query(
    `UPDATE payments SET status = 'completed',
       reference_code = COALESCE($2, reference_code)
     WHERE payment_id = $1 AND status = 'pending'
     RETURNING payment_id, amount, method, status`,
    [paymentId, referenceCode ?? null]
  );
  return rows[0] ?? null;
}

export async function failPayment(paymentId) {
  const { rows } = await pool.query(
    `UPDATE payments SET status = 'failed' WHERE payment_id = $1 AND status = 'pending' RETURNING payment_id`,
    [paymentId]
  );
  return rows[0] ?? null;
}

export async function voidPayment(paymentId, { actorId, reason } = {}) {
  const existing = await pool.query('SELECT * FROM payments WHERE payment_id = $1', [paymentId]);
  if (existing.rows.length === 0) throw new HttpError(404, 'Payment not found');
  const payment = existing.rows[0];
  if (payment.status === 'voided') throw new HttpError(409, 'Payment is already voided');
  if (payment.status === 'refunded') throw new HttpError(409, 'Refunded payments cannot be voided');

  const { rows } = await pool.query(
    `UPDATE payments
     SET status = 'voided', voided_at = CURRENT_TIMESTAMP, void_reason = $2, voided_by = $3
     WHERE payment_id = $1
     RETURNING payment_id, status, voided_at, void_reason`,
    [paymentId, reason ?? null, actorId ?? null]
  );
  await writeAuditLog({ userId: actorId, tableName: 'payments', recordPk: paymentId, action: 'void', oldValue: { status: payment.status }, newValue: { status: 'voided', reason: reason ?? null } });
  return rows[0];
}

export async function refundPayment(paymentId, { actorId, amount, reason } = {}) {
  const existing = await pool.query('SELECT * FROM payments WHERE payment_id = $1', [paymentId]);
  if (existing.rows.length === 0) throw new HttpError(404, 'Payment not found');
  const payment = existing.rows[0];
  if (payment.status !== 'completed' && payment.status !== 'partially_refunded') {
    throw new HttpError(409, 'Only completed payments can be refunded');
  }

  const refundAmount = Number(amount);
  if (!Number.isFinite(refundAmount) || refundAmount <= 0) throw new HttpError(422, 'Refund amount must be positive');
  const alreadyRefunded = Number(payment.refunded_amount ?? 0);
  const paymentAmount = Number(payment.amount);
  if (alreadyRefunded + refundAmount > paymentAmount) {
    throw new HttpError(422, 'Refund amount exceeds remaining payment balance');
  }

  const totalRefunded = alreadyRefunded + refundAmount;
  const nextStatus = totalRefunded >= paymentAmount ? 'refunded' : 'partially_refunded';
  const { rows } = await pool.query(
    `UPDATE payments
     SET refunded_amount = $2, status = $3,
         void_reason = COALESCE(void_reason, $4), voided_by = COALESCE(voided_by, $5)
     WHERE payment_id = $1
     RETURNING payment_id, amount, refunded_amount, status`,
    [paymentId, totalRefunded, nextStatus, reason ?? null, actorId ?? null]
  );
  await writeAuditLog({
    userId: actorId,
    tableName: 'payments',
    recordPk: paymentId,
    action: 'refund',
    oldValue: { status: payment.status, refunded_amount: alreadyRefunded },
    newValue: { status: nextStatus, refunded_amount: totalRefunded, reason: reason ?? null },
  });
  return rows[0];
}
