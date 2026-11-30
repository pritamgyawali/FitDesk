import { pool } from '../db/pool.js';
import HttpError from '../utils/httpError.js';
import { writeAuditLog } from '../utils/audit.js';

export async function listCompensation({ userId, page = 1, limit = 20 }) {
  const conditions = ['1=1'];
  const params = [];
  if (userId) { params.push(userId); conditions.push(`sc.user_id = $${params.length}`); }
  const where = conditions.join(' AND ');
  const [dataRes, countRes] = await Promise.all([
    pool.query(
      `SELECT sc.compensation_id, sc.user_id, sc.base_salary, sc.pay_frequency, sc.effective_date::text AS effective_date,
              sc.end_date::text AS end_date, sc.notes, sc.created_at, u.name AS user_name, u.email AS user_email, u.is_active AS user_active, r.role_name
       FROM staff_compensation sc
       JOIN users u ON u.user_id = sc.user_id
       JOIN user_roles r ON r.role_id = u.role_id
       WHERE ${where}
       ORDER BY sc.effective_date DESC, sc.compensation_id DESC
       LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
      [...params, limit, (page - 1) * limit]
    ),
    pool.query(`SELECT COUNT(*)::int AS total FROM staff_compensation sc WHERE ${where}`, params),
  ]);
  return { compensation: dataRes.rows, total: countRes.rows[0].total, page, limit };
}

export async function createCompensation(data, actorId) {
  const user = await pool.query(
    `SELECT u.user_id, r.role_name FROM users u JOIN user_roles r ON r.role_id = u.role_id WHERE u.user_id = $1`,
    [data.userId]
  );
  if (user.rows.length === 0) throw new HttpError(404, 'User not found');
  if (!['receptionist', 'trainer'].includes(user.rows[0].role_name)) {
    throw new HttpError(422, 'Compensation can only be set for receptionist or trainer users');
  }
  const { rows } = await pool.query(
    `INSERT INTO staff_compensation (user_id, base_salary, pay_frequency, effective_date, end_date, notes, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7)
     RETURNING compensation_id, user_id, base_salary, pay_frequency, effective_date::text AS effective_date, end_date::text AS end_date, notes, created_at`,
    [data.userId, data.baseSalary, data.payFrequency, data.effectiveDate, data.endDate ?? null, data.notes ?? null, actorId ?? null]
  );
  await writeAuditLog({ userId: actorId, tableName: 'staff_compensation', recordPk: rows[0].compensation_id, action: 'create', newValue: rows[0] });
  return rows[0];
}

export async function updateCompensation(compensationId, data, actorId) {
  const existing = await pool.query('SELECT * FROM staff_compensation WHERE compensation_id = $1', [compensationId]);
  if (existing.rows.length === 0) return null;
  const before = existing.rows[0];
  const fields = [];
  const params = [compensationId];
  const map = { baseSalary: 'base_salary', payFrequency: 'pay_frequency', effectiveDate: 'effective_date', endDate: 'end_date', notes: 'notes' };
  for (const [k, col] of Object.entries(map)) {
    if (data[k] !== undefined) { params.push(data[k]); fields.push(`${col} = $${params.length}`); }
  }
  if (fields.length === 0) return before;
  fields.push('updated_at = CURRENT_TIMESTAMP');
  const { rows } = await pool.query(
    `UPDATE staff_compensation SET ${fields.join(', ')} WHERE compensation_id = $1
     RETURNING compensation_id, user_id, base_salary, pay_frequency, effective_date::text AS effective_date, end_date::text AS end_date, notes, created_at`,
    params
  );
  await writeAuditLog({ userId: actorId, tableName: 'staff_compensation', recordPk: compensationId, action: 'update', oldValue: before, newValue: rows[0] });
  return rows[0];
}

export async function listSalaryPayments({ userId, page = 1, limit = 20 }) {
  const conditions = ['1=1'];
  const params = [];
  if (userId) { params.push(userId); conditions.push(`sp.user_id = $${params.length}`); }
  const where = conditions.join(' AND ');
  const [dataRes, countRes] = await Promise.all([
    pool.query(
      `SELECT sp.salary_payment_id, sp.user_id, sp.compensation_id, sp.period_start::text AS period_start, sp.period_end::text AS period_end,
              sp.amount, sp.payment_date::text AS payment_date, sp.method, sp.reference_code, sp.notes, sp.paid_by, sp.created_at,
              u.name AS user_name, u.is_active AS user_active, r.role_name, pb.name AS paid_by_name
       FROM salary_payments sp
       JOIN users u ON u.user_id = sp.user_id
       JOIN user_roles r ON r.role_id = u.role_id
       LEFT JOIN users pb ON pb.user_id = sp.paid_by
       WHERE ${where}
       ORDER BY sp.payment_date DESC, sp.salary_payment_id DESC
       LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
      [...params, limit, (page - 1) * limit]
    ),
    pool.query(`SELECT COUNT(*)::int AS total, COALESCE(SUM(amount),0)::numeric AS total_amount FROM salary_payments sp WHERE ${where}`, params),
  ]);
  return { payments: dataRes.rows, total: countRes.rows[0].total, totalAmount: countRes.rows[0].total_amount, page, limit };
}

export async function createSalaryPayment(data, actorId) {
  const user = await pool.query('SELECT user_id FROM users WHERE user_id = $1', [data.userId]);
  if (user.rows.length === 0) throw new HttpError(404, 'User not found');
  if (data.compensationId) {
    const comp = await pool.query('SELECT compensation_id FROM staff_compensation WHERE compensation_id = $1 AND user_id = $2', [data.compensationId, data.userId]);
    if (comp.rows.length === 0) throw new HttpError(422, 'Compensation record not found for this user');
  }
  const { rows } = await pool.query(
    `INSERT INTO salary_payments (user_id, compensation_id, period_start, period_end, amount, payment_date, method, reference_code, notes, paid_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
     RETURNING salary_payment_id, user_id, compensation_id, period_start::text AS period_start, period_end::text AS period_end,
               amount, payment_date::text AS payment_date, method, reference_code, notes, paid_by, created_at`,
    [data.userId, data.compensationId ?? null, data.periodStart ?? null, data.periodEnd ?? null, data.amount, data.paymentDate, data.method ?? 'cash', data.referenceCode ?? null, data.notes ?? null, actorId ?? null]
  );
  await writeAuditLog({ userId: actorId, tableName: 'salary_payments', recordPk: rows[0].salary_payment_id, action: 'create', newValue: rows[0] });
  return rows[0];
}