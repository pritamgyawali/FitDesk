import bcrypt from 'bcryptjs';
import crypto from 'node:crypto';
import { pool, withTenant } from '../db/pool.js';
import HttpError from '../utils/httpError.js';
import { writeAuditLog } from '../utils/audit.js';
import { ensureBillingAccountForFranchise, ensureBillingAccountForIndependentGym, getServiceConfig, getBusinessToday, computeDueState } from './serviceBilling.service.js';

async function assertAdmin(adminId, { platformOnly = false } = {}) {
  const { rows } = await pool.query(
    `SELECT admin_id, admin_type, franchise_id, is_active, token_version
     FROM admins WHERE admin_id = $1`,
    [adminId]
  );
  const admin = rows[0];
  if (!admin || !admin.is_active) throw new HttpError(403, 'Admin access denied');
  if (platformOnly && admin.admin_type !== 'platform') throw new HttpError(403, 'Platform admin required');
  return admin;
}

export async function logPlatform(adminId, { action, targetType, targetId, details, ip }) {
  await pool.query(
    `INSERT INTO platform_audit_logs (admin_id, action, target_type, target_id, details, ip)
     VALUES ($1,$2,$3,$4,$5,$6)`,
    [adminId, action, targetType ?? null, targetId == null ? null : String(targetId), details ? JSON.stringify(details) : null, ip ?? null]
  );
}

export async function listAdmins(actorId) {
  const actor = await assertAdmin(actorId);
  if (actor.admin_type === 'platform') {
    const { rows } = await pool.query(
      `SELECT a.admin_id, a.name, a.email, a.admin_type, a.franchise_id, f.name AS franchise_name, a.is_active, a.last_login_at, a.created_at, a.created_by_admin_id
       FROM admins a LEFT JOIN franchises f ON f.franchise_id = a.franchise_id
       ORDER BY a.created_at DESC, a.admin_id DESC`
    );
    return rows;
  }
  // franchise admin: only own franchise admins, read-only, no platform admins
  const { rows } = await pool.query(
    `SELECT a.admin_id, a.name, a.email, a.admin_type, a.franchise_id, f.name AS franchise_name, a.is_active, a.last_login_at, a.created_at
     FROM admins a LEFT JOIN franchises f ON f.franchise_id = a.franchise_id
     WHERE a.admin_type = 'franchise' AND a.franchise_id = $1
     ORDER BY a.created_at DESC, a.admin_id DESC`,
    [actor.franchise_id]
  );
  return rows;
}

export async function createFranchise(actorId, { name, slug, trialDays = 30 }, ip) {
  await assertAdmin(actorId, { platformOnly: true });
  const { rows } = await pool.query(
    `INSERT INTO franchises (name, slug) VALUES ($1,$2) RETURNING franchise_id, name, slug, is_active, created_at`,
    [name.trim(), slug.trim().toLowerCase()]
  );
  await ensureBillingAccountForFranchise(rows[0].franchise_id, trialDays);
  await logPlatform(actorId, { action: 'create_franchise', targetType: 'franchise', targetId: rows[0].franchise_id, details: { ...rows[0], trialDays }, ip });
  return rows[0];
}

export async function listFranchises(actorId) {
  await assertAdmin(actorId, { platformOnly: true });
  const { rows } = await pool.query(`SELECT franchise_id, name, slug, is_active, created_at FROM franchises ORDER BY name ASC`);
  return rows;
}

async function ensureSlugUnique(slug) {
  const { rows } = await pool.query('SELECT 1 FROM gyms WHERE slug = $1', [slug]);
  if (rows.length > 0) throw new HttpError(409, 'Gym slug already exists');
}

export async function createGym(actorId, data, ip) {
  await assertAdmin(actorId, { platformOnly: true });
  const slug = data.slug.trim().toLowerCase();
  await ensureSlugUnique(slug);

  return await pool.query('BEGIN').then(() => null).catch(() => null); // no-op, use manual tx
}

export async function createGymWithOwner(actorId, data, ip) {
  await assertAdmin(actorId, { platformOnly: true });
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const slug = data.slug.trim().toLowerCase();
    const exists = await client.query('SELECT 1 FROM gyms WHERE slug=$1', [slug]);
    if (exists.rows.length > 0) throw new HttpError(409, 'Gym slug already exists');

    const trialDays = Math.max(0, Number(data.trialDays ?? 30));
    let franchiseId = data.franchiseId ?? null;
    let newFranchiseId = null;
    if (data.newFranchise) {
      const f = await client.query(
        `INSERT INTO franchises (name, slug) VALUES ($1,$2) RETURNING franchise_id`,
        [data.newFranchise.name.trim(), data.newFranchise.slug.trim().toLowerCase()]
      );
      franchiseId = f.rows[0].franchise_id;
      newFranchiseId = franchiseId;
    }

    const g = await client.query(
      `INSERT INTO gyms (name, slug, franchise_id, is_active) VALUES ($1,$2,$3,true) RETURNING gym_id, name, slug, franchise_id, is_active`,
      [data.name.trim(), slug, franchiseId]
    );
    const gym = g.rows[0];

    // Billing account: franchise account covers all outlets; independent gym gets its own account.
    if (franchiseId) {
      const ba = await client.query(`INSERT INTO billing_accounts (franchise_id) VALUES ($1) ON CONFLICT (franchise_id) DO UPDATE SET franchise_id=EXCLUDED.franchise_id RETURNING account_id`, [franchiseId]);
      await client.query(
        `INSERT INTO service_subscriptions (account_id, paid_until, trial_until, billing_period)
         VALUES ($1, (CURRENT_DATE + ($2 || ' days')::interval)::date, (CURRENT_DATE + ($2 || ' days')::interval)::date, 'monthly')
         ON CONFLICT (account_id) DO NOTHING`,
        [ba.rows[0].account_id, String(trialDays)]
      );
    } else {
      const ba = await client.query(`INSERT INTO billing_accounts (gym_id) VALUES ($1) ON CONFLICT (gym_id) DO UPDATE SET gym_id=EXCLUDED.gym_id RETURNING account_id`, [gym.gym_id]);
      await client.query(
        `INSERT INTO service_subscriptions (account_id, paid_until, trial_until, billing_period)
         VALUES ($1, (CURRENT_DATE + ($2 || ' days')::interval)::date, (CURRENT_DATE + ($2 || ' days')::interval)::date, 'monthly')
         ON CONFLICT (account_id) DO NOTHING`,
        [ba.rows[0].account_id, String(trialDays)]
      );
    }

    let owner = null;
    let tempPassword = null;
    if (data.owner) {
      const email = data.owner.email.toLowerCase().trim();
      const emailExists = await client.query('SELECT public.email_exists_anywhere($1) AS exists', [email]);
      if (emailExists.rows[0]?.exists) throw new HttpError(409, 'Email already exists in users or admins');
      tempPassword = data.owner.password ?? crypto.randomBytes(9).toString('base64url');
      const hash = await bcrypt.hash(tempPassword, 12);
      const role = await client.query(`SELECT role_id FROM user_roles WHERE role_name='owner'`);
      const u = await client.query(
        `INSERT INTO users (gym_id, name, email, phone, role_id, password_hash, must_change_password, is_active)
         VALUES ($1,$2,$3,$4,$5,$6,true,true)
         RETURNING user_id, name, email`,
        [gym.gym_id, data.owner.name.trim(), email, data.owner.phone ?? null, role.rows[0].role_id, hash]
      );
      owner = u.rows[0];
    }

    let device = null;
    let deviceSecret = null;
    if (data.device) {
      deviceSecret = crypto.randomBytes(32).toString('hex');
      const secretHash = crypto.createHash('sha256').update(deviceSecret).digest('hex');
      const d = await client.query(
        `INSERT INTO devices (gym_id, name, secret_hash, is_active, created_by_admin_id)
         VALUES ($1,$2,$3,true,$4)
         RETURNING device_id, name`,
        [gym.gym_id, data.device.name.trim(), secretHash, actorId]
      );
      device = d.rows[0];
    }

    await client.query('COMMIT');
    await logPlatform(actorId, { action: 'create_gym', targetType: 'gym', targetId: gym.gym_id, details: { gym, owner: owner?.user_id ?? null }, ip });
    return { gym, owner, tempPassword: data.owner?.password ? undefined : tempPassword, device, deviceSecret };
  } catch (err) {
    try { await client.query('ROLLBACK'); } catch {}
    throw err;
  } finally {
    client.release();
  }
}

export async function transferGym(actorId, { gymId, franchiseId, newFranchise }, ip) {
  await assertAdmin(actorId, { platformOnly: true });
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const gymRes = await client.query('SELECT gym_id, name, franchise_id FROM gyms WHERE gym_id=$1 FOR UPDATE', [gymId]);
    if (!gymRes.rows[0]) throw new HttpError(404, 'Gym not found');
    let targetFranchiseId = franchiseId ?? null;
    let createdFranchiseId = null;
    if (newFranchise) {
      const f = await client.query(`INSERT INTO franchises (name, slug) VALUES ($1,$2) RETURNING franchise_id`, [newFranchise.name.trim(), newFranchise.slug.trim().toLowerCase()]);
      targetFranchiseId = f.rows[0].franchise_id;
      createdFranchiseId = targetFranchiseId;
    }
    if (targetFranchiseId !== null) {
      const f = await client.query('SELECT franchise_id FROM franchises WHERE franchise_id=$1', [targetFranchiseId]);
      if (!f.rows[0]) throw new HttpError(404, 'Franchise not found');
    }
    const before = gymRes.rows[0];

    // Ensure billing accounts exist for target
    if (targetFranchiseId !== null) {
      const ba = await client.query(`INSERT INTO billing_accounts (franchise_id) VALUES ($1) ON CONFLICT (franchise_id) DO UPDATE SET franchise_id=EXCLUDED.franchise_id RETURNING account_id`, [targetFranchiseId]);
      await client.query(`INSERT INTO service_subscriptions (account_id, paid_until, trial_until, billing_period) VALUES ($1, (CURRENT_DATE + INTERVAL '30 days')::date, (CURRENT_DATE + INTERVAL '30 days')::date, 'monthly') ON CONFLICT (account_id) DO NOTHING`, [ba.rows[0].account_id]);
    } else {
      const ba = await client.query(`INSERT INTO billing_accounts (gym_id) VALUES ($1) ON CONFLICT (gym_id) DO UPDATE SET gym_id=EXCLUDED.gym_id RETURNING account_id`, [gymId]);
      await client.query(`INSERT INTO service_subscriptions (account_id, paid_until, trial_until, billing_period) VALUES ($1, (CURRENT_DATE + INTERVAL '30 days')::date, (CURRENT_DATE + INTERVAL '30 days')::date, 'monthly') ON CONFLICT (account_id) DO NOTHING`, [ba.rows[0].account_id]);
    }

    const { rows } = await client.query(`UPDATE gyms SET franchise_id=$2 WHERE gym_id=$1 RETURNING gym_id, name, slug, franchise_id, is_active`, [gymId, targetFranchiseId]);
    await client.query('COMMIT');

    // Billing warning (both accounts' due state)
    const config = await getServiceConfig();
    const today = await getBusinessToday();
    async function accountState(accountWhere, params) {
      const r = await pool.query(
        `SELECT ba.account_id, ss.paid_until, ss.grace_days FROM billing_accounts ba LEFT JOIN service_subscriptions ss ON ss.account_id=ba.account_id WHERE ${accountWhere} LIMIT 1`,
        params
      );
      const a = r.rows[0];
      if (!a?.paid_until) return null;
      const due = computeDueState({ today, paidUntil: a.paid_until, graceDays: a.grace_days, dueSoonDays: config.due_soon_days });
      return { account_id: a.account_id, paid_until: a.paid_until, ...due };
    }
    const oldAccount = before.franchise_id
      ? await accountState('ba.franchise_id=$1', [before.franchise_id])
      : await accountState('ba.gym_id=$1', [gymId]);
    const newAccount = targetFranchiseId
      ? await accountState('ba.franchise_id=$1', [targetFranchiseId])
      : await accountState('ba.gym_id=$1', [gymId]);
    const warning = { message: 'Gym transfer changed billing account. Review due states.', oldAccount, newAccount };

    await logPlatform(actorId, { action: 'transfer_gym', targetType: 'gym', targetId: gymId, details: { before, after: rows[0], billingWarning: warning }, ip });
    return { ...rows[0], billingWarning: warning };
  } catch (err) {
    try { await client.query('ROLLBACK'); } catch {}
    throw err;
  } finally { client.release(); }
}

export async function setGymActive(actorId, { gymId, isActive }, ip) {
  await assertAdmin(actorId, { platformOnly: true });
  const { rows } = await pool.query(`UPDATE gyms SET is_active=$2 WHERE gym_id=$1 RETURNING gym_id, name, slug, franchise_id, is_active`, [gymId, Boolean(isActive)]);
  if (!rows[0]) throw new HttpError(404, 'Gym not found');
  await logPlatform(actorId, { action: isActive ? 'reactivate_gym' : 'suspend_gym', targetType: 'gym', targetId: gymId, details: { is_active: Boolean(isActive) }, ip });
  return rows[0];
}

export async function createAdmin(actorId, data, ip) {
  const actor = await assertAdmin(actorId, { platformOnly: true });
  const email = data.email.toLowerCase().trim();
  const exists = await pool.query('SELECT public.email_exists_anywhere($1) AS exists', [email]);
  if (exists.rows[0]?.exists) throw new HttpError(409, 'Email already exists');
  if (!['platform', 'franchise'].includes(data.adminType)) throw new HttpError(422, 'Invalid admin type');

  let franchiseId = data.franchiseId ?? null;
  if (data.adminType === 'platform') {
    franchiseId = null;
  } else {
    if (data.newFranchise) {
      const f = await pool.query(`INSERT INTO franchises (name, slug) VALUES ($1,$2) RETURNING franchise_id`, [data.newFranchise.name.trim(), data.newFranchise.slug.trim().toLowerCase()]);
      franchiseId = f.rows[0].franchise_id;
    }
    if (!franchiseId) throw new HttpError(422, 'Franchise admin requires franchiseId or newFranchise');
    const f = await pool.query('SELECT franchise_id FROM franchises WHERE franchise_id=$1', [franchiseId]);
    if (!f.rows[0]) throw new HttpError(404, 'Franchise not found');
  }

  const tempPassword = data.password ?? crypto.randomBytes(12).toString('base64url');
  const hash = await bcrypt.hash(tempPassword, 12);
  const { rows } = await pool.query(
    `INSERT INTO admins (name, email, password_hash, admin_type, franchise_id, is_active, must_change_password, twofa_enabled, created_by_admin_id)
     VALUES ($1,$2,$3,$4,$5,true,true,false,$6)
     RETURNING admin_id, name, email, admin_type, franchise_id, is_active, created_at`,
    [data.name.trim(), email, hash, data.adminType, franchiseId, actorId]
  );
  await logPlatform(actorId, { action: 'create_admin', targetType: 'admin', targetId: rows[0].admin_id, details: { admin_type: rows[0].admin_type, franchise_id: rows[0].franchise_id }, ip });
  return { admin: rows[0], tempPassword: data.password ? undefined : tempPassword };
}

export async function resetFranchiseAdminPassword(actorId, targetAdminId, ip) {
  await assertAdmin(actorId, { platformOnly: true });
  const target = await pool.query('SELECT admin_id, admin_type, is_active FROM admins WHERE admin_id=$1', [targetAdminId]);
  if (!target.rows[0]) throw new HttpError(404, 'Admin not found');
  if (target.rows[0].admin_type !== 'franchise') throw new HttpError(403, 'Only franchise admin passwords can be reset here');
  const tempPassword = crypto.randomBytes(12).toString('base64url');
  const hash = await bcrypt.hash(tempPassword, 12);
  await pool.query(`UPDATE admins SET password_hash=$2, must_change_password=true, token_version=token_version+1 WHERE admin_id=$1`, [targetAdminId, hash]);
  await logPlatform(actorId, { action: 'reset_franchise_admin_password', targetType: 'admin', targetId: targetAdminId, details: { token_version_bumped: true }, ip });
  return { tempPassword };
}

export async function setFranchiseAdminActive(actorId, targetAdminId, isActive, ip) {
  await assertAdmin(actorId, { platformOnly: true });
  const target = await pool.query('SELECT admin_id, admin_type FROM admins WHERE admin_id=$1', [targetAdminId]);
  if (!target.rows[0]) throw new HttpError(404, 'Admin not found');
  if (target.rows[0].admin_type !== 'franchise') throw new HttpError(403, 'Only franchise admins can be deactivated/reactivated here');
  const { rows } = await pool.query(`UPDATE admins SET is_active=$2, token_version=token_version+1 WHERE admin_id=$1 RETURNING admin_id, name, email, admin_type, franchise_id, is_active`, [targetAdminId, Boolean(isActive)]);
  await logPlatform(actorId, { action: isActive ? 'reactivate_franchise_admin' : 'deactivate_franchise_admin', targetType: 'admin', targetId: targetAdminId, ip });
  return rows[0];
}

export async function moveFranchiseAdmin(actorId, targetAdminId, { franchiseId }, ip) {
  await assertAdmin(actorId, { platformOnly: true });
  const target = await pool.query('SELECT admin_id, admin_type, franchise_id FROM admins WHERE admin_id=$1', [targetAdminId]);
  if (!target.rows[0]) throw new HttpError(404, 'Admin not found');
  if (target.rows[0].admin_type !== 'franchise') throw new HttpError(403, 'Only franchise admins can be moved');
  const f = await pool.query('SELECT franchise_id FROM franchises WHERE franchise_id=$1', [franchiseId]);
  if (!f.rows[0]) throw new HttpError(404, 'Franchise not found');
  const { rows } = await pool.query(
    `UPDATE admins SET franchise_id=$2, token_version=token_version+1 WHERE admin_id=$1 RETURNING admin_id, name, email, admin_type, franchise_id, is_active`,
    [targetAdminId, franchiseId]
  );
  await logPlatform(actorId, { action: 'move_franchise_admin', targetType: 'admin', targetId: targetAdminId, details: { before_franchise_id: target.rows[0].franchise_id, after_franchise_id: franchiseId }, ip });
  return rows[0];
}

export async function listGyms(actorId) {
  await assertAdmin(actorId, { platformOnly: true });
  const { rows } = await pool.query(
    `SELECT g.gym_id, g.name, g.slug, g.is_active, g.franchise_id, f.name AS franchise_name, g.created_at
     FROM gyms g
     LEFT JOIN franchises f ON f.franchise_id = g.franchise_id
     ORDER BY g.created_at DESC, g.gym_id DESC`
  );
  return rows;
}

export async function listPlatformAuditLogs(actorId, { limit = 50, offset = 0 } = {}) {
  await assertAdmin(actorId, { platformOnly: true });
  const { rows } = await pool.query(
    `SELECT l.id, l.admin_id, a.name AS admin_name, l.action, l.target_type, l.target_id, l.details, l.ip, l.created_at
     FROM platform_audit_logs l
     LEFT JOIN admins a ON a.admin_id = l.admin_id
     ORDER BY l.created_at DESC, l.id DESC
     LIMIT $1 OFFSET $2`,
    [limit, offset]
  );
  return rows;
}

async function billingSummaryForAccount(accountId) {
  if (!accountId) return null;
  const today = await getBusinessToday(pool);
  const { rows } = await pool.query(
    `SELECT ba.account_id, ba.franchise_id, ba.gym_id, ss.paid_until, ss.trial_until, ss.grace_days, ss.flag_snoozed_until, ss.flag_snooze_reason, ss.flag_snoozed_by_admin_id, ss.billing_period,
            a.name AS snoozed_by_name
     FROM billing_accounts ba
     LEFT JOIN service_subscriptions ss ON ss.account_id = ba.account_id
     LEFT JOIN admins a ON a.admin_id = ss.flag_snoozed_by_admin_id
     WHERE ba.account_id = $1`,
    [accountId]
  );
  const acct = rows[0];
  if (!acct) return null;
  const state = computeDueState({ paidUntil: acct.paid_until, trialUntil: acct.trial_until, graceDays: acct.grace_days, snoozeUntil: acct.flag_snoozed_until }, today);
  const inv = await pool.query(`SELECT invoice_id, status, total, due_date, period_end, created_at FROM service_invoices WHERE account_id=$1 ORDER BY created_at DESC, invoice_id DESC LIMIT 1`, [accountId]);
  const pay = await pool.query(`SELECT payment_id, status, amount, paid_on, created_at FROM service_payments WHERE account_id=$1 ORDER BY created_at DESC, payment_id DESC LIMIT 1`, [accountId]);
  return {
    accountId: acct.account_id,
    paidUntil: acct.paid_until,
    trialUntil: acct.trial_until,
    snoozeUntil: acct.flag_snoozed_until,
    snoozeReason: acct.flag_snooze_reason,
    snoozedBy: acct.snoozed_by_name,
    billingPeriod: acct.billing_period,
    state,
    latestInvoice: inv.rows[0] ?? null,
    latestPayment: pay.rows[0] ?? null,
  };
}

async function gymCounts(gymId) {
  return withTenant(gymId, async () => {
    const [members, devices, owners] = await Promise.all([
      pool.query('SELECT COUNT(*)::int AS count FROM members'),
      pool.query('SELECT COUNT(*)::int AS count FROM devices'),
      pool.query(`SELECT name, email FROM users u JOIN user_roles r ON r.role_id=u.role_id WHERE r.role_name='owner' AND u.is_active=true ORDER BY u.user_id ASC`),
    ]);
    return { members: members.rows[0].count, devices: devices.rows[0].count, owners: owners.rows };
  });
}

export async function getFranchiseDetail(actorId, franchiseId) {
  await assertAdmin(actorId, { platformOnly: true });
  const f = await pool.query('SELECT franchise_id, name, slug, created_at FROM franchises WHERE franchise_id=$1', [franchiseId]);
  if (!f.rows[0]) throw new HttpError(404, 'Franchise not found');
  const [gymsRes, adminsRes, accountRes] = await Promise.all([
    pool.query(`SELECT g.gym_id, g.name, g.slug, g.is_active, g.created_at FROM gyms g WHERE g.franchise_id=$1 ORDER BY g.created_at DESC, g.gym_id DESC`, [franchiseId]),
    pool.query(`SELECT admin_id, name, email, is_active, last_login_at FROM admins WHERE franchise_id=$1 AND admin_type='franchise' ORDER BY created_at DESC`, [franchiseId]),
    pool.query(`SELECT account_id FROM billing_accounts WHERE franchise_id=$1`, [franchiseId]),
  ]);
  const gyms = [];
  for (const g of gymsRes.rows) {
    const counts = await gymCounts(g.gym_id);
    gyms.push({ ...g, ...counts });
  }
  const billing = await billingSummaryForAccount(accountRes.rows[0]?.account_id ?? null);
  return { franchise: f.rows[0], gyms, admins: adminsRes.rows, billing, outlets: gyms.length, deviceCount: gyms.reduce((s, g) => s + g.devices, 0), memberCount: gyms.reduce((s, g) => s + g.members, 0) };
}

export async function getGymDetail(actorId, gymId) {
  await assertAdmin(actorId, { platformOnly: true });
  const g = await pool.query(`SELECT g.gym_id, g.name, g.slug, g.is_active, g.franchise_id, f.name AS franchise_name, g.created_at FROM gyms g LEFT JOIN franchises f ON f.franchise_id=g.franchise_id WHERE g.gym_id=$1`, [gymId]);
  if (!g.rows[0]) throw new HttpError(404, 'Gym not found');
  const gym = g.rows[0];
  const counts = await gymCounts(gymId);
  let billing = null;
  if (gym.franchise_id) {
    const acct = await pool.query('SELECT account_id FROM billing_accounts WHERE franchise_id=$1', [gym.franchise_id]);
    billing = await billingSummaryForAccount(acct.rows[0]?.account_id ?? null);
  } else {
    const acct = await pool.query('SELECT account_id FROM billing_accounts WHERE gym_id=$1', [gymId]);
    billing = await billingSummaryForAccount(acct.rows[0]?.account_id ?? null);
  }
  return { gym: { ...gym, ...counts }, billing, independent: !gym.franchise_id };
}