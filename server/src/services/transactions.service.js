import { pool } from '../db/pool.js';

export async function listTransactions({ page = 1, limit = 30 }) {
  const offset = (page - 1) * limit;

  const [rowsRes, totalsRes] = await Promise.all([
    pool.query(
      `SELECT * FROM (
        SELECT
          'payment_in'::text AS type,
          pm.payment_id::text AS ref_id,
          pm.date::text AS date,
          COALESCE(trim(m.full_name), 'Member payment') AS description,
          (pm.amount - COALESCE(pm.refunded_amount, 0))::numeric AS amount_in,
          0::numeric AS amount_out,
          pm.method,
          pm.status
        FROM payments pm
        LEFT JOIN members m ON m.member_id = pm.member_id
        WHERE pm.status IN ('completed', 'partially_refunded', 'refunded')

        UNION ALL

        SELECT
          'expense'::text AS type,
          e.expense_id::text AS ref_id,
          e.expense_date::text AS date,
          COALESCE(e.category, 'Expense') || CASE WHEN e.vendor IS NOT NULL AND e.vendor <> '' THEN ' — ' || e.vendor ELSE '' END AS description,
          0::numeric AS amount_in,
          e.amount::numeric AS amount_out,
          'cash'::text AS method,
          'recorded'::text AS status
        FROM expenses e

        UNION ALL

        SELECT
          'salary_payment'::text AS type,
          sp.salary_payment_id::text AS ref_id,
          sp.payment_date::text AS date,
          'Salary — ' || COALESCE(trim(u.name), 'Staff') AS description,
          0::numeric AS amount_in,
          sp.amount::numeric AS amount_out,
          sp.method,
          'paid'::text AS status
        FROM salary_payments sp
        LEFT JOIN users u ON u.user_id = sp.user_id

        UNION ALL

        SELECT
          'compensation'::text AS type,
          sc.compensation_id::text AS ref_id,
          sc.effective_date::text AS date,
          'Compensation — ' || COALESCE(trim(u.name), 'Staff') || ' (' || sc.pay_frequency || ')' AS description,
          0::numeric AS amount_in,
          sc.base_salary::numeric AS amount_out,
          'n/a'::text AS method,
          CASE WHEN sc.end_date IS NULL OR sc.end_date >= CURRENT_DATE THEN 'active' ELSE 'ended' END AS status
        FROM staff_compensation sc
        LEFT JOIN users u ON u.user_id = sc.user_id
      ) t
      ORDER BY date DESC, type DESC, ref_id DESC
      LIMIT $1 OFFSET $2`,
      [limit, offset]
    ),
    pool.query(
      `SELECT
        COALESCE((SELECT SUM(amount - COALESCE(refunded_amount, 0)) FROM payments WHERE status IN ('completed', 'partially_refunded', 'refunded')), 0)::numeric AS total_received,
        COALESCE((SELECT SUM(amount) FROM expenses), 0)::numeric AS total_expenses,
        COALESCE((SELECT SUM(amount) FROM salary_payments), 0)::numeric AS total_salary,
        COALESCE((SELECT SUM(base_salary) FROM staff_compensation), 0)::numeric AS total_compensation,
        (
          COALESCE((SELECT COUNT(*) FROM payments WHERE status IN ('completed', 'partially_refunded', 'refunded')), 0)
          + COALESCE((SELECT COUNT(*) FROM expenses), 0)
          + COALESCE((SELECT COUNT(*) FROM salary_payments), 0)
          + COALESCE((SELECT COUNT(*) FROM staff_compensation), 0)
        )::int AS total_count`
    ),
  ]);

  const totals = totalsRes.rows[0];
  const totalReceived = Number(totals.total_received);
  const totalExpenses = Number(totals.total_expenses);
  const totalSalary = Number(totals.total_salary);
  const totalCompensation = Number(totals.total_compensation);
  const totalSpent = totalExpenses + totalSalary + totalCompensation;

  return {
    transactions: rowsRes.rows,
    totals: {
      totalReceived,
      totalExpenses,
      totalSalary,
      totalCompensation,
      totalSpent,
      net: totalReceived - totalSpent,
    },
    total: totals.total_count,
    page,
    limit,
  };
}