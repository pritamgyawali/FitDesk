import 'dotenv/config';
import { pool } from './pool.js';

async function main() {
  const today = (await pool.query(`SELECT ((CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Kathmandu')::date) AS today`)).rows[0].today;
  const { rows: accounts } = await pool.query(`SELECT account_id FROM billing_accounts ORDER BY account_id`);
  let created = 0;
  for (const a of accounts) {
    const exists = await pool.query(
      `SELECT 1 FROM usage_snapshots WHERE account_id=$1 AND ((taken_at AT TIME ZONE 'Asia/Kathmandu')::date) = $2::date LIMIT 1`,
      [a.account_id, today]
    );
    if (exists.rows.length) continue;
    // Reuse service logic by inline minimal snapshot; keep script cron-ready and idempotent per day.
    const { createUsageSnapshot } = await import('../services/serviceBilling.service.js');
    await createUsageSnapshot(a.account_id);
    created++;
  }
  console.log(`[usage-snapshot] date=${today} accounts=${accounts.length} created=${created}`);
  await pool.end();
}

main().catch((err) => { console.error('[usage-snapshot] failed', err); process.exit(1); });