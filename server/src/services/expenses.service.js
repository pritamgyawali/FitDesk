import { pool } from '../db/pool.js';
import { writeAuditLog } from '../utils/audit.js';

export async function listExpenses({ category, from, to, page = 1, limit = 20 }) {
  const conditions = ['1=1'];
  const params = [];
  if (category) { params.push(category); conditions.push(`e.category = $${params.length}`); }
  if (from) { params.push(from); conditions.push(`e.expense_date >= $${params.length}`); }
  if (to) { params.push(to); conditions.push(`e.expense_date <= $${params.length}`); }
  const where = conditions.join(' AND ');
  const [dataRes, countRes] = await Promise.all([
    pool.query(
      `SELECT e.expense_id, e.category, e.amount, e.expense_date::text AS expense_date, e.vendor, e.notes, e.reference_code,
              e.created_by, e.created_at, u.name AS created_by_name
       FROM expenses e
       LEFT JOIN users u ON u.user_id = e.created_by
       WHERE ${where}
       ORDER BY e.expense_date DESC, e.expense_id DESC
       LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
      [...params, limit, (page - 1) * limit]
    ),
    pool.query(`SELECT COUNT(*)::int AS total, COALESCE(SUM(amount),0)::numeric AS total_amount FROM expenses e WHERE ${where}`, params),
  ]);
  return { expenses: dataRes.rows, total: countRes.rows[0].total, totalAmount: countRes.rows[0].total_amount, page, limit };
}

export async function createExpense(data, actorId) {
  const { rows } = await pool.query(
    `INSERT INTO expenses (category, amount, expense_date, vendor, notes, reference_code, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7)
     RETURNING expense_id, category, amount, expense_date::text AS expense_date, vendor, notes, reference_code, created_by, created_at`,
    [data.category.trim(), data.amount, data.expenseDate, data.vendor ?? null, data.notes ?? null, data.referenceCode ?? null, actorId ?? null]
  );
  await writeAuditLog({ userId: actorId, tableName: 'expenses', recordPk: rows[0].expense_id, action: 'create', newValue: rows[0] });
  return rows[0];
}

export async function updateExpense(expenseId, data, actorId) {
  const existing = await pool.query('SELECT * FROM expenses WHERE expense_id = $1', [expenseId]);
  if (existing.rows.length === 0) return null;
  const before = existing.rows[0];
  const fields = [];
  const params = [expenseId];
  const map = { category: 'category', amount: 'amount', expenseDate: 'expense_date', vendor: 'vendor', notes: 'notes', referenceCode: 'reference_code' };
  for (const [k, col] of Object.entries(map)) {
    if (data[k] !== undefined) { params.push(data[k]); fields.push(`${col} = $${params.length}`); }
  }
  if (fields.length === 0) return before;
  const { rows } = await pool.query(
    `UPDATE expenses SET ${fields.join(', ')} WHERE expense_id = $1
     RETURNING expense_id, category, amount, expense_date::text AS expense_date, vendor, notes, reference_code, created_by, created_at`,
    params
  );
  await writeAuditLog({ userId: actorId, tableName: 'expenses', recordPk: expenseId, action: 'update', oldValue: before, newValue: rows[0] });
  return rows[0];
}

export async function deleteExpense(expenseId, actorId) {
  const existing = await pool.query('SELECT * FROM expenses WHERE expense_id = $1', [expenseId]);
  if (existing.rows.length === 0) return false;
  await pool.query('DELETE FROM expenses WHERE expense_id = $1', [expenseId]);
  await writeAuditLog({ userId: actorId, tableName: 'expenses', recordPk: expenseId, action: 'delete', oldValue: existing.rows[0] });
  return true;
}