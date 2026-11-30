import { pool } from '../db/pool.js';
import HttpError from '../utils/httpError.js';
import { calculateServiceFee } from './serviceFee.js';
import { BUSINESS_TZ, computeDueState } from './serviceBillingState.js';

export { computeDueState };

function dateOnly(v) {
  if (v == null) return null;
  if (v instanceof Date) {
    const y = v.getFullYear();
    const m = String(v.getMonth() + 1).padStart(2, '0');
    const d = String(v.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
  const s = String(v);
  return s.length >= 10 ? s.slice(0, 10) : s;
}

async function logPlatform(adminId, { action, targetType, targetId, details, ip }) {
  await pool.query(
    `INSERT INTO platform_audit_logs (admin_id, action, target_type, target_id, details, ip)
     VALUES ($1,$2,$3,$4,$5,$6)`,
    [adminId, action, targetType ?? null, targetId == null ? null : String(targetId), details ? JSON.stringify(details) : null, ip ?? null]
  );
}

async function assertPlatformAdmin(adminId) {
  const { rows } = await pool.query(`SELECT admin_id, admin_type, is_active FROM admins WHERE admin_id=$1`, [adminId]);
  const admin = rows[0];
  if (!admin || !admin.is_active) throw new HttpError(403, 'Admin access denied');
  if (admin.admin_type !== 'platform') throw new HttpError(403, 'Platform admin required');
  return admin;
}

export async function getServiceConfig() {
  const { rows } = await pool.query(`SELECT * FROM service_config WHERE id=1`);
  return rows[0] ?? { due_soon_days: 7, auto_suspend_after_days: null, max_snooze_days: 30 };
}

export async function getBusinessToday(client = pool) {
  const { rows } = await client.query(`SELECT to_char((CURRENT_TIMESTAMP AT TIME ZONE '${BUSINESS_TZ}')::date, 'YYYY-MM-DD') AS today`);
  return rows[0].today;
}

// computeDueState exported from ./serviceBillingState.js

async function getAccountRow(accountId, client = pool) {
  const { rows } = await client.query(
    `SELECT ba.account_id, ba.franchise_id, ba.gym_id,
            f.name AS franchise_name, g.name AS gym_name, g.slug AS gym_slug,
            ss.paid_until, ss.grace_days, ss.billing_period, ss.custom_fee, ss.custom_fee_reason,
            ss.discount_percent, ss.trial_until, ss.flag_snoozed_until, ss.flag_snooze_reason, ss.flag_snoozed_by_admin_id
     FROM billing_accounts ba
     LEFT JOIN franchises f ON f.franchise_id = ba.franchise_id
     LEFT JOIN gyms g ON g.gym_id = ba.gym_id
     LEFT JOIN service_subscriptions ss ON ss.account_id = ba.account_id
     WHERE ba.account_id = $1`,
    [accountId]
  );
  return rows[0] ?? null;
}

export async function resolveAccountForGym(gymId, client = pool) {
  const { rows } = await client.query(
    `SELECT g.gym_id, g.name AS gym_name, g.franchise_id, f.name AS franchise_name,
            ba.account_id
     FROM gyms g
     LEFT JOIN franchises f ON f.franchise_id = g.franchise_id
     LEFT JOIN billing_accounts ba ON ba.franchise_id = g.franchise_id OR (g.franchise_id IS NULL AND ba.gym_id = g.gym_id)
     WHERE g.gym_id = $1
     LIMIT 1`,
    [gymId]
  );
  return rows[0] ?? null;
}

export async function getServiceStatusForGym(gymId, { role }) {
  const config = await getServiceConfig();
  const today = await getBusinessToday();
  const account = await resolveAccountForGym(gymId);
  if (!account?.account_id) throw new HttpError(404, 'Billing account not found');

  const row = await getAccountRow(account.account_id);
  const due = computeDueState({ today, paidUntil: row.paid_until, graceDays: row.grace_days, dueSoonDays: config.due_soon_days });
  const snoozed = row.flag_snoozed_until && String(row.flag_snoozed_until) >= String(today);
  const showBanner = !snoozed && ['due_soon', 'overdue', 'critical'].includes(due.state);

  const base = {
    accountId: row.account_id,
    state: due.state,
    daysLeft: due.daysLeft,
    showBanner,
    snoozed: Boolean(snoozed),
  };

  if (['receptionist', 'trainer'].includes(role)) {
    return { ...base, message: showBanner ? 'Service fee due, please contact your owner' : null };
  }

  // owner or franchise admin (franchise admin uses same endpoint via resolved access)
  const out = {
    ...base,
    paidUntil: row.paid_until,
    billingPeriod: row.billing_period,
    franchiseId: row.franchise_id,
    gymId: row.gym_id,
    accountName: row.franchise_name || row.gym_name,
  };

  if (role === 'owner' && row.franchise_id) {
    // outlet owner in franchise: only date and status of franchise subscription, no amounts/invoices
    return out;
  }
  // independent owner or franchise admin: include invoices/payments
  if (role === 'owner' || role === 'franchise_admin') {
    const inv = await pool.query(
      `SELECT invoice_id, period_start, period_end, issue_date, due_date, total, status
       FROM service_invoices WHERE account_id=$1 ORDER BY created_at DESC LIMIT 50`,
      [row.account_id]
    );
    const pay = await pool.query(
      `SELECT payment_id, invoice_id, amount, method, status, paid_on, reference_code
       FROM service_payments WHERE account_id=$1 ORDER BY created_at DESC LIMIT 50`,
      [row.account_id]
    );
    out.invoices = inv.rows;
    out.payments = pay.rows;
  }
  return out;
}

export async function listBillingAccounts(adminId, { filter, search } = {}) {
  await assertPlatformAdmin(adminId);
  const config = await getServiceConfig();
  const today = await getBusinessToday();
  const { rows } = await pool.query(
    `SELECT ba.account_id, ba.franchise_id, ba.gym_id, f.name AS franchise_name, g.name AS gym_name,
            ss.paid_until, ss.grace_days, ss.billing_period, ss.flag_snoozed_until, ss.flag_snooze_reason,
            (SELECT COUNT(*)::int FROM gyms gx WHERE gx.franchise_id = ba.franchise_id AND gx.is_active=true) AS franchise_outlets,
            (SELECT COUNT(*)::int FROM devices d JOIN gyms gd ON gd.gym_id=d.gym_id WHERE (ba.franchise_id IS NOT NULL AND gd.franchise_id=ba.franchise_id) OR (ba.gym_id IS NOT NULL AND d.gym_id=ba.gym_id)) AS devices
     FROM billing_accounts ba
     LEFT JOIN franchises f ON f.franchise_id=ba.franchise_id
     LEFT JOIN gyms g ON g.gym_id=ba.gym_id
     LEFT JOIN service_subscriptions ss ON ss.account_id=ba.account_id
     ORDER BY ba.account_id DESC`
  );
  let items = rows.map((r) => {
    const due = computeDueState({ today, paidUntil: r.paid_until, graceDays: r.grace_days, dueSoonDays: config.due_soon_days });
    const snoozed = r.flag_snoozed_until && String(r.flag_snoozed_until) >= String(today);
    return {
      ...r,
      outlets: r.franchise_id ? r.franchise_outlets : 1,
      state: due.state,
      daysLeft: due.daysLeft,
      snoozed: Boolean(snoozed),
      accountType: r.franchise_id ? 'franchise' : 'independent_gym',
      name: r.franchise_name || r.gym_name,
    };
  });
  if (filter === 'overdue') items = items.filter((i) => ['overdue', 'critical'].includes(i.state));
  if (filter === 'due_soon') items = items.filter((i) => i.state === 'due_soon');
  if (filter === 'snoozed') items = items.filter((i) => i.snoozed);
  if (filter === 'franchise') items = items.filter((i) => i.accountType === 'franchise');
  if (filter === 'independent') items = items.filter((i) => i.accountType === 'independent_gym');
  if (search) {
    const s = search.toLowerCase();
    items = items.filter((i) => (i.name || '').toLowerCase().includes(s));
  }
  return { accounts: items, config };
}

export async function getPricingConfig(client = pool) {
  const { rows } = await client.query(`SELECT * FROM pricing_configs ORDER BY effective_from DESC, config_id DESC LIMIT 1`);
  return rows[0];
}

export async function listPricingConfigs(adminId) {
  await assertPlatformAdmin(adminId);
  const { rows } = await pool.query(`SELECT * FROM pricing_configs ORDER BY effective_from DESC, config_id DESC LIMIT 50`);
  return rows;
}

export async function createPricingConfig(adminId, data) {
  await assertPlatformAdmin(adminId);
  const { rows } = await pool.query(
    `INSERT INTO pricing_configs (effective_from, created_by_admin_id, base_fee_per_outlet, included_devices_per_outlet, per_extra_device_fee, included_gb, per_extra_gb_fee, per_extra_outlet_fee, period_discounts, tax_percent, min_fee, rounding_step, notes)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING *`,
    [
      data.effectiveFrom ?? new Date().toISOString().slice(0, 10),
      adminId,
      data.baseFeePerOutlet, data.includedDevicesPerOutlet, data.perExtraDeviceFee,
      data.includedGb, data.perExtraGbFee, data.perExtraOutletFee,
      JSON.stringify(data.periodDiscounts ?? { monthly: 0, quarterly: 0, yearly: 0 }),
      data.taxPercent, data.minFee, data.roundingStep ?? 0.01, data.notes ?? null,
    ]
  );
  await logPlatform(adminId, { action: 'create_pricing_config', targetType: 'pricing_config', targetId: rows[0].config_id, details: { config_id: rows[0].config_id } });
  return rows[0];
}

async function getUsageMetricsForAccount(accountId, client = pool) {
  const acc = await getAccountRow(accountId, client);
  if (!acc) throw new HttpError(404, 'Billing account not found');
  let gymIds = [];
  if (acc.franchise_id) {
    const { rows } = await client.query(`SELECT gym_id FROM gyms WHERE franchise_id=$1 AND is_active=true`, [acc.franchise_id]);
    gymIds = rows.map((r) => r.gym_id);
  } else if (acc.gym_id) {
    gymIds = [acc.gym_id];
  }
  if (gymIds.length === 0) return { outlets: 0, devices: 0, dataBytes: 0, members: 0, attendanceRows: 0, gymIds };

  const { rows: devRows } = await client.query(`SELECT COUNT(*)::int AS count FROM devices WHERE gym_id = ANY($1::int[]) AND is_active=true`, [gymIds]);
  const { rows: memRows } = await client.query(`SELECT COUNT(*)::int AS count FROM members WHERE gym_id = ANY($1::int[])`, [gymIds]);
  const { rows: attRows } = await client.query(`SELECT COUNT(*)::int AS count FROM attendance WHERE gym_id = ANY($1::int[])`, [gymIds]);

  // Estimated data bytes: sum(n_live_tup * avg_width) for tenant tables with rows for these gyms.
  // This is an estimate based on pg_stat_user_tables/pg_stats; it is not exact storage size.
  const { rows: sizeRows } = await client.query(
    `WITH gym_tables AS (
       SELECT c.oid, c.relname, a.attname
       FROM pg_class c
       JOIN pg_namespace n ON n.oid=c.relnamespace
       JOIN pg_attribute a ON a.attrelid=c.oid AND a.attname='gym_id'
       WHERE n.nspname='public' AND c.relkind='r' AND c.relname NOT IN ('gyms')
     ),
     counts AS (
       SELECT gt.relname,
              (SELECT COALESCE(SUM(s.avg_width), 0) FROM pg_stats s WHERE s.schemaname='public' AND s.tablename=gt.relname) AS avg_width
       FROM gym_tables gt
     )
     SELECT relname, avg_width FROM counts`
  );
  let dataBytes = 0;
  for (const t of sizeRows) {
    try {
      const { rows: c } = await client.query(`SELECT COUNT(*)::bigint AS count FROM ${t.relname} WHERE gym_id = ANY($1::int[])`, [gymIds]);
      dataBytes += Number(c[0]?.count || 0) * Number(t.avg_width || 0);
    } catch { /* ignore tables we can't count */ }
  }

  return {
    outlets: gymIds.length,
    devices: devRows[0]?.count ?? 0,
    dataBytes: Math.max(0, Math.round(dataBytes)),
    members: memRows[0]?.count ?? 0,
    attendanceRows: attRows[0]?.count ?? 0,
    gymIds,
  };
}

export async function createUsageSnapshot(accountId, client = pool) {
  const metrics = await getUsageMetricsForAccount(accountId, client);
  const { rows } = await client.query(
    `INSERT INTO usage_snapshots (account_id, outlets, devices, data_bytes, members, attendance_rows, estimation_method)
     VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
    [accountId, metrics.outlets, metrics.devices, metrics.dataBytes, metrics.members, metrics.attendanceRows,
     'Estimate: sum(tenant table row count for gym_ids * pg_stats.avg_width). Not exact on-disk size.']
  );
  return { snapshot: rows[0], metrics };
}

export async function getQuote(adminId, accountId, overrides = {}) {
  await assertPlatformAdmin(adminId);
  const pricing = await getPricingConfig();
  if (!pricing) throw new HttpError(422, 'No pricing config found');
  const metrics = await getUsageMetricsForAccount(accountId);
  const fee = calculateServiceFee({
    outlets: overrides.outlets ?? metrics.outlets,
    devices: overrides.devices ?? metrics.devices,
    dataBytes: overrides.dataBytes ?? metrics.dataBytes,
    period: overrides.period ?? 'monthly',
    discountPercent: overrides.discountPercent ?? 0,
    customFee: overrides.customFee,
    pricing,
  });
  return { pricingConfig: pricing, metrics, fee };
}

function addPeriod(dateStr, period) {
  const d = new Date(`${dateOnly(dateStr)}T00:00:00Z`);
  if (period === 'quarterly') d.setUTCMonth(d.getUTCMonth() + 3);
  else if (period === 'yearly') d.setUTCFullYear(d.getUTCFullYear() + 1);
  else d.setUTCMonth(d.getUTCMonth() + 1);
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}

export async function createInvoiceFromQuote(adminId, { accountId, periodStart, periodEnd, dueDate, period, overrides = {}, notes }) {
  await assertPlatformAdmin(adminId);
  const { pricingConfig, metrics, fee } = await getQuote(adminId, accountId, { ...overrides, period });
  const { snapshot } = await createUsageSnapshot(accountId);
  const start = periodStart ?? (await getBusinessToday());
  const end = periodEnd ?? addPeriod(start, period ?? 'monthly');
  const { rows } = await pool.query(
    `INSERT INTO service_invoices (account_id, period_start, period_end, issue_date, due_date, line_items, subtotal, discount, tax, total, status, pricing_config_id, usage_snapshot_id, created_by_admin_id, notes)
     VALUES ($1,$2,$3,(CURRENT_TIMESTAMP AT TIME ZONE '${BUSINESS_TZ}')::date,$4,$5,$6,$7,$8,$9,'draft',$10,$11,$12,$13)
     RETURNING *`,
    [accountId, start, end, dueDate ?? end, JSON.stringify(fee.lineItems), fee.subtotalBeforeDiscounts, fee.periodDiscountAmount + fee.manualDiscountAmount, fee.taxAmount, fee.total, pricingConfig.config_id, snapshot.snapshot_id, adminId, notes ?? null]
  );
  await logPlatform(adminId, { action: 'create_service_invoice', targetType: 'service_invoice', targetId: rows[0].invoice_id, details: { account_id: accountId, total: rows[0].total, status: 'draft' } });
  return { invoice: rows[0], quote: { pricingConfig, metrics, fee, snapshot } };
}

export async function issueInvoice(adminId, invoiceId) {
  await assertPlatformAdmin(adminId);
  const { rows } = await pool.query(`UPDATE service_invoices SET status='issued', updated_at=CURRENT_TIMESTAMP WHERE invoice_id=$1 AND status='draft' RETURNING *`, [invoiceId]);
  if (!rows[0]) throw new HttpError(404, 'Draft invoice not found');
  await logPlatform(adminId, { action: 'issue_service_invoice', targetType: 'service_invoice', targetId: invoiceId, details: { status: 'issued' } });
  return rows[0];
}

export async function voidServiceInvoice(adminId, invoiceId, reason) {
  await assertPlatformAdmin(adminId);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query(`SELECT * FROM service_invoices WHERE invoice_id=$1 FOR UPDATE`, [invoiceId]);
    const inv = rows[0];
    if (!inv) throw new HttpError(404, 'Invoice not found');
    if (inv.status === 'void') throw new HttpError(409, 'Invoice already voided');
    const upd = await client.query(
      `UPDATE service_invoices SET status='void', notes = COALESCE(notes,'') || $2, updated_at=CURRENT_TIMESTAMP WHERE invoice_id=$1 RETURNING *`,
      [invoiceId, `\n[VOID] ${reason}`]
    );
    await recomputePaidUntil(client, inv.account_id);
    await client.query('COMMIT');
    await logPlatform(adminId, { action: 'void_service_invoice', targetType: 'service_invoice', targetId: invoiceId, details: { before: { status: inv.status, total: inv.total }, after: { status: 'void' }, reason } });
    return upd.rows[0];
  } catch (err) {
    try { await client.query('ROLLBACK'); } catch {}
    throw err;
  } finally { client.release(); }
}

async function recomputePaidUntil(client, accountId) {
  // paid_until = max(trial baseline, max(period_end of invoices fully covered by completed payments))
  // Simpler/defensible: start from current paid_until and extend only via recordServicePayment; on void recompute from all completed payments + paid invoices.
  // We'll recompute from subscription.trial_until baseline and completed payments covering invoices in chronological order.
  const { rows: subRows } = await client.query(`SELECT paid_until, trial_until FROM service_subscriptions WHERE account_id=$1 FOR UPDATE`, [accountId]);
  if (!subRows[0]) return null;
  const baseline = subRows[0].trial_until ?? subRows[0].paid_until;
  let paidUntil = dateOnly(baseline);
  const { rows: invRows } = await client.query(
    `SELECT i.invoice_id, i.period_end, i.total,
            COALESCE(SUM(CASE WHEN p.status='completed' THEN p.amount ELSE 0 END),0) AS paid_amount
     FROM service_invoices i
     LEFT JOIN service_payments p ON p.invoice_id=i.invoice_id
     WHERE i.account_id=$1 AND i.status IN ('issued','paid')
     GROUP BY i.invoice_id
     ORDER BY i.period_end ASC, i.invoice_id ASC`,
    [accountId]
  );
  for (const inv of invRows) {
    if (Number(inv.paid_amount) + 0.0001 >= Number(inv.total)) {
      const pe = dateOnly(inv.period_end);
      if (pe > paidUntil) paidUntil = pe;
      await client.query(`UPDATE service_invoices SET status='paid', updated_at=CURRENT_TIMESTAMP WHERE invoice_id=$1 AND status!='void'`, [inv.invoice_id]);
    } else {
      await client.query(`UPDATE service_invoices SET status='issued', updated_at=CURRENT_TIMESTAMP WHERE invoice_id=$1 AND status='paid'`, [inv.invoice_id]);
    }
  }
  await client.query(`UPDATE service_subscriptions SET paid_until=$2, updated_at=CURRENT_TIMESTAMP WHERE account_id=$1`, [accountId, paidUntil]);
  return paidUntil;
}

export async function recordServicePayment({ accountId, invoiceId = null, amount, method, provider = null, providerTxnId = null, referenceCode = null, paidOn = null, recordedByAdminId = null, status = 'completed', notes = null }) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    if (provider && providerTxnId) {
      const existing = await client.query(
        `SELECT * FROM service_payments WHERE provider=$1 AND provider_txn_id=$2 LIMIT 1`,
        [provider, providerTxnId]
      );
      if (existing.rows[0]) {
        await client.query('COMMIT');
        return { payment: existing.rows[0], idempotent: true };
      }
    }

    const today = await getBusinessToday(client);
    const payDate = paidOn ?? today;
    const { rows } = await client.query(
      `INSERT INTO service_payments (account_id, invoice_id, amount, method, provider, provider_txn_id, reference_code, status, paid_on, recorded_by_admin_id, notes)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
       RETURNING *`,
      [accountId, invoiceId, amount, method, provider, providerTxnId, referenceCode, status, payDate, recordedByAdminId, notes]
    );
    const payment = rows[0];

    if (status === 'completed') {
      // Extend paid_until from max(today, current paid_until) for covered invoice; then recompute for consistency.
      if (invoiceId) {
        const inv = await client.query(`SELECT invoice_id, total, period_end, status FROM service_invoices WHERE invoice_id=$1 AND account_id=$2 FOR UPDATE`, [invoiceId, accountId]);
        if (inv.rows[0]) {
          const paid = await client.query(`SELECT COALESCE(SUM(amount),0) AS paid FROM service_payments WHERE invoice_id=$1 AND status='completed'`, [invoiceId]);
          if (Number(paid.rows[0].paid) + 0.0001 >= Number(inv.rows[0].total)) {
            const sub = await client.query(`SELECT paid_until FROM service_subscriptions WHERE account_id=$1 FOR UPDATE`, [accountId]);
            const current = dateOnly(sub.rows[0]?.paid_until ?? today);
            const todayStr = dateOnly(today);
            const base = current > todayStr ? current : todayStr;
            const periodEnd = dateOnly(inv.rows[0].period_end);
            const newPaidUntil = periodEnd > base ? periodEnd : base;
            await client.query(`UPDATE service_subscriptions SET paid_until=$2, updated_at=CURRENT_TIMESTAMP WHERE account_id=$1`, [accountId, newPaidUntil]);
            await client.query(`UPDATE service_invoices SET status='paid', updated_at=CURRENT_TIMESTAMP WHERE invoice_id=$1`, [invoiceId]);
          }
        }
      }
      await recomputePaidUntil(client, accountId);
    }

    await client.query('COMMIT');
    return { payment, idempotent: false };
  } catch (err) {
    try { await client.query('ROLLBACK'); } catch {}
    if (err?.code === '23505') throw new HttpError(409, 'Duplicate payment reference/provider transaction');
    throw err;
  } finally {
    client.release();
  }
}

export async function voidServicePayment(adminId, paymentId, reason) {
  await assertPlatformAdmin(adminId);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query(`SELECT * FROM service_payments WHERE payment_id=$1 FOR UPDATE`, [paymentId]);
    const p = rows[0];
    if (!p) throw new HttpError(404, 'Payment not found');
    if (p.status === 'void') throw new HttpError(409, 'Payment already voided');
    const before = { ...p };
    const upd = await client.query(
      `UPDATE service_payments SET status='void', voided_at=CURRENT_TIMESTAMP, void_reason=$2, voided_by_admin_id=$3 WHERE payment_id=$1 RETURNING *`,
      [paymentId, reason ?? null, adminId]
    );
    await recomputePaidUntil(client, p.account_id);
    await client.query('COMMIT');
    await logPlatform(adminId, { action: 'void_service_payment', targetType: 'service_payment', targetId: paymentId, details: { before: { status: before.status, amount: before.amount }, after: { status: 'void' }, reason } });
    return upd.rows[0];
  } catch (err) {
    try { await client.query('ROLLBACK'); } catch {}
    throw err;
  } finally { client.release(); }
}

export async function snoozeBillingFlag(adminId, { accountId, until, reason }, ip) {
  await assertPlatformAdmin(adminId);
  const config = await getServiceConfig();
  const today = await getBusinessToday();
  const maxUntil = new Date(`${today}T00:00:00Z`);
  maxUntil.setUTCDate(maxUntil.getUTCDate() + Number(config.max_snooze_days ?? 30));
  const maxStr = maxUntil.toISOString().slice(0, 10);
  if (!until || String(until) > maxStr) throw new HttpError(422, `Snooze end date cannot exceed ${maxStr}`);
  if (String(until) < String(today)) throw new HttpError(422, 'Snooze end date must be today or later');
  const before = await getAccountRow(accountId);
  if (!before) throw new HttpError(404, 'Billing account not found');
  const { rows } = await pool.query(
    `UPDATE service_subscriptions SET flag_snoozed_until=$2, flag_snooze_reason=$3, flag_snoozed_by_admin_id=$4, updated_at=CURRENT_TIMESTAMP
     WHERE account_id=$1 RETURNING *`,
    [accountId, until, reason, adminId]
  );
  await logPlatform(adminId, { action: 'snooze_billing_flag', targetType: 'billing_account', targetId: accountId, details: { before: { flag_snoozed_until: before.flag_snoozed_until }, after: { flag_snoozed_until: until, reason } }, ip });
  return rows[0];
}

export async function clearBillingSnooze(adminId, accountId, ip) {
  await assertPlatformAdmin(adminId);
  const before = await getAccountRow(accountId);
  if (!before) throw new HttpError(404, 'Billing account not found');
  const { rows } = await pool.query(
    `UPDATE service_subscriptions SET flag_snoozed_until=NULL, flag_snooze_reason=NULL, flag_snoozed_by_admin_id=NULL, updated_at=CURRENT_TIMESTAMP WHERE account_id=$1 RETURNING *`,
    [accountId]
  );
  await logPlatform(adminId, { action: 'clear_billing_snooze', targetType: 'billing_account', targetId: accountId, details: { before: { flag_snoozed_until: before.flag_snoozed_until } }, ip });
  return rows[0];
}

export async function getAccountDetail(adminId, accountId) {
  await assertPlatformAdmin(adminId);
  const config = await getServiceConfig();
  const today = await getBusinessToday();
  const row = await getAccountRow(accountId);
  if (!row) throw new HttpError(404, 'Billing account not found');
  const due = computeDueState({ today, paidUntil: row.paid_until, graceDays: row.grace_days, dueSoonDays: config.due_soon_days });
  const snoozed = row.flag_snoozed_until && String(row.flag_snoozed_until) >= String(today);
  const metrics = await getUsageMetricsForAccount(accountId);
  const invoices = await pool.query(`SELECT * FROM service_invoices WHERE account_id=$1 ORDER BY created_at DESC LIMIT 100`, [accountId]);
  const payments = await pool.query(`SELECT * FROM service_payments WHERE account_id=$1 ORDER BY created_at DESC LIMIT 100`, [accountId]);
  const snapshots = await pool.query(`SELECT * FROM usage_snapshots WHERE account_id=$1 ORDER BY taken_at DESC LIMIT 20`, [accountId]);
  return { account: { ...row, state: due.state, daysLeft: due.daysLeft, snoozed: Boolean(snoozed) }, metrics, invoices: invoices.rows, payments: payments.rows, snapshots: snapshots.rows, config };
}

export async function ensureBillingAccountForFranchise(franchiseId, trialDays = 30) {
  const { rows: existing } = await pool.query(`SELECT account_id FROM billing_accounts WHERE franchise_id=$1`, [franchiseId]);
  if (existing[0]) return existing[0].account_id;
  const { rows } = await pool.query(`INSERT INTO billing_accounts (franchise_id) VALUES ($1) RETURNING account_id`, [franchiseId]);
  await pool.query(
    `INSERT INTO service_subscriptions (account_id, paid_until, trial_until, billing_period)
     VALUES ($1, (CURRENT_DATE + ($2 || ' days')::interval)::date, (CURRENT_DATE + ($2 || ' days')::interval)::date, 'monthly')
     ON CONFLICT (account_id) DO NOTHING`,
    [rows[0].account_id, String(Math.max(0, Number(trialDays ?? 30)))]
  );
  return rows[0].account_id;
}

export async function ensureBillingAccountForIndependentGym(gymId, trialDays = 30) {
  const { rows: g } = await pool.query(`SELECT franchise_id FROM gyms WHERE gym_id=$1`, [gymId]);
  if (g[0]?.franchise_id) return ensureBillingAccountForFranchise(g[0].franchise_id, trialDays);
  const { rows: existing } = await pool.query(`SELECT account_id FROM billing_accounts WHERE gym_id=$1`, [gymId]);
  if (existing[0]) return existing[0].account_id;
  const { rows } = await pool.query(`INSERT INTO billing_accounts (gym_id) VALUES ($1) RETURNING account_id`, [gymId]);
  await pool.query(
    `INSERT INTO service_subscriptions (account_id, paid_until, trial_until, billing_period)
     VALUES ($1, (CURRENT_DATE + ($2 || ' days')::interval)::date, (CURRENT_DATE + ($2 || ' days')::interval)::date, 'monthly')
     ON CONFLICT (account_id) DO NOTHING`,
    [rows[0].account_id, String(Math.max(0, Number(trialDays ?? 30)))]
  );
  return rows[0].account_id;
}

export async function generateUpcomingInvoices(adminId, { days = 14, dryRun = false } = {}) {
  await assertPlatformAdmin(adminId);
  const { rows: subs } = await pool.query(
    `SELECT ss.account_id, ss.paid_until, ss.billing_period, ba.franchise_id, ba.gym_id, f.name AS franchise_name, g.name AS gym_name
     FROM service_subscriptions ss
     JOIN billing_accounts ba ON ba.account_id = ss.account_id
     LEFT JOIN franchises f ON f.franchise_id = ba.franchise_id
     LEFT JOIN gyms g ON g.gym_id = ba.gym_id
     WHERE ss.paid_until <= ((CURRENT_TIMESTAMP AT TIME ZONE '${BUSINESS_TZ}')::date + ($1 || ' days')::interval)::date`,
    [String(days)]
  );
  const created = [];
  for (const sub of subs.rows) {
    const periodStart = dateOnly(sub.paid_until);
    const periodEnd = addPeriod(periodStart, sub.billing_period);
    const exists = await pool.query(
      `SELECT 1 FROM service_invoices WHERE account_id=$1 AND period_start=$2 AND period_end=$3 AND status!='void' LIMIT 1`,
      [sub.account_id, periodStart, periodEnd]
    );
    if (exists.rows.length) continue;
    if (dryRun) {
      const quote = await getQuote(adminId, sub.account_id, { period: sub.billing_period });
      created.push({ account_id: sub.account_id, account_name: sub.franchise_name || sub.gym_name, period_start: periodStart, period_end: periodEnd, total: quote.fee.total, billing_period: sub.billing_period });
    } else {
      const inv = await createInvoiceFromQuote(adminId, { accountId: sub.account_id, periodStart, periodEnd, dueDate: periodStart, period: sub.billing_period, notes: 'Auto-draft: upcoming renewal' });
      created.push(inv.invoice);
    }
  }
  return created;
}

export async function getServiceInvoice(adminId, invoiceId) {
  await assertPlatformAdmin(adminId);
  const { rows } = await pool.query(
    `SELECT i.*, ba.franchise_id, ba.gym_id, f.name AS franchise_name, g.name AS gym_name
     FROM service_invoices i
     JOIN billing_accounts ba ON ba.account_id=i.account_id
     LEFT JOIN franchises f ON f.franchise_id=ba.franchise_id
     LEFT JOIN gyms g ON g.gym_id=ba.gym_id
     WHERE i.invoice_id=$1`, [invoiceId]
  );
  if (!rows[0]) throw new HttpError(404, 'Invoice not found');
  const pay = await pool.query(`SELECT * FROM service_payments WHERE invoice_id=$1 AND status='completed' ORDER BY paid_on ASC`, [invoiceId]);
  const paid = pay.rows.reduce((s, p) => s + Number(p.amount), 0);
  return { invoice: rows[0], payments: pay.rows, balance: Math.max(0, Number(rows[0].total) - paid) };
}

export async function getServiceInvoiceForAccount(accountId, invoiceId) {
  const { rows } = await pool.query(
    `SELECT i.*, ba.franchise_id, ba.gym_id, f.name AS franchise_name, g.name AS gym_name
     FROM service_invoices i
     JOIN billing_accounts ba ON ba.account_id=i.account_id
     LEFT JOIN franchises f ON f.franchise_id=ba.franchise_id
     LEFT JOIN gyms g ON g.gym_id=ba.gym_id
     WHERE i.invoice_id=$1 AND i.account_id=$2`, [invoiceId, accountId]
  );
  if (!rows[0]) throw new HttpError(404, 'Invoice not found');
  const pay = await pool.query(`SELECT * FROM service_payments WHERE invoice_id=$1 AND status='completed' ORDER BY paid_on ASC`, [invoiceId]);
  const paid = pay.rows.reduce((s, p) => s + Number(p.amount), 0);
  return { invoice: rows[0], payments: pay.rows, balance: Math.max(0, Number(rows[0].total) - paid) };
}

export async function updateSubscription(adminId, accountId, data) {
  await assertPlatformAdmin(adminId);
  const before = await getAccountRow(accountId);
  if (!before) throw new HttpError(404, 'Billing account not found');
  const { rows } = await pool.query(
    `UPDATE service_subscriptions SET
       billing_period = COALESCE($2, billing_period),
       grace_days = COALESCE($3, grace_days),
       discount_percent = COALESCE($4, discount_percent),
       custom_fee = $5,
       custom_fee_reason = $6,
       trial_until = COALESCE($7, trial_until),
       updated_at = CURRENT_TIMESTAMP
     WHERE account_id=$1 RETURNING *`,
    [accountId, data.billingPeriod, data.graceDays, data.discountPercent, data.customFee ?? null, data.customFeeReason ?? null, data.trialUntil]
  );
  await logPlatform(adminId, { action: 'update_service_subscription', targetType: 'billing_account', targetId: accountId, details: { before: { billing_period: before.billing_period, grace_days: before.grace_days, discount_percent: before.discount_percent, custom_fee: before.custom_fee }, after: { billing_period: rows[0].billing_period, grace_days: rows[0].grace_days, discount_percent: rows[0].discount_percent, custom_fee: rows[0].custom_fee } } });
  return rows[0];
}