import { pool } from '../db/pool.js';

export async function getDashboardStats() {
  const monthRes = await pool.query(
    `SELECT to_char(date_trunc('month', CURRENT_DATE), 'FMMonth yyyy') AS label`
  );

  const [membersRes, activeSubsRes, expiringRes, revenueRes, todayRes] = await Promise.all([
    pool.query(`SELECT COUNT(*)::int AS total FROM members WHERE is_active = true`),
    pool.query(
      `SELECT COUNT(*)::int AS total FROM memberships
       WHERE is_paused = false AND expiry_date >= CURRENT_DATE`
    ),
    pool.query(
      `SELECT COUNT(DISTINCT ms.member_id)::int AS total FROM memberships ms
       JOIN members m ON m.member_id = ms.member_id AND m.is_active = true
       WHERE ms.is_paused = false AND ms.expiry_date BETWEEN CURRENT_DATE AND CURRENT_DATE + 7`
    ),
    pool.query(
      `SELECT COALESCE(SUM(amount), 0) AS total FROM payments
       WHERE status = 'completed' AND date >= date_trunc('month', CURRENT_DATE)`
    ),
    pool.query(`SELECT COUNT(*)::int AS total FROM attendance WHERE date = CURRENT_DATE`),
  ]);

  return {
    month: monthRes.rows[0].label,
    totalMembers: membersRes.rows[0].total,
    activeSubscriptions: activeSubsRes.rows[0].total,
    expiringSoon: expiringRes.rows[0].total,
    revenueThisMonth: revenueRes.rows[0].total,
    todayCheckIns: todayRes.rows[0].total,
  };
}
