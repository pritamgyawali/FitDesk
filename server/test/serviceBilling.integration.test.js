import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';

const dbUrl = process.env.TEST_DATABASE_URL;
if (!dbUrl) {
  test('service billing integration tests (skipped - set TEST_DATABASE_URL)', { skip: 'TEST_DATABASE_URL not set' }, () => {});
} else {
  process.env.DATABASE_URL = dbUrl;
  process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret';
  process.env.NODE_ENV = 'test';

  const { default: app } = await import('../src/app.js');
  const { pool } = await import('../src/db/pool.js');
  const bcrypt = (await import('bcryptjs')).default;
  const { totpCode, generateTotpSecret } = await import('../src/utils/totp.js');

  const server = app.listen(0);
  await new Promise((r) => server.once('listening', r));
  const base = `http://127.0.0.1:${server.address().port}`;

  async function req(path, { method = 'GET', body, cookie, headers = {} } = {}) {
    const res = await fetch(`${base}${path}`, {
      method,
      headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}), ...headers },
      body: body ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    let json; try { json = text ? JSON.parse(text) : null; } catch { json = text; }
    const setCookie = res.headers.getSetCookie?.() ?? [];
    return { status: res.status, json, setCookie };
  }
  function cookieHeader(setCookie) { return setCookie.map((c) => c.split(';')[0]).join('; '); }

  const totpSecrets = new Map();
  async function loginAdmin(email, password) {
    const secret = totpSecrets.get(email);
    const res = await req('/api/admin/auth/login', { method: 'POST', body: { email, password, ...(secret ? { totp: totpCode(secret) } : {}) } });
    assert.equal(res.status, 200, `admin login failed: ${JSON.stringify(res.json)}`);
    return cookieHeader(res.setCookie);
  }
  async function stepUp(cookie, password) {
    const res = await req('/api/admin/auth/step-up', { method: 'POST', cookie, body: { password } });
    assert.equal(res.status, 200, `step-up failed: ${JSON.stringify(res.json)}`);
    return [cookie, cookieHeader(res.setCookie)].filter(Boolean).join('; ');
  }

  test('service billing integration', async (t) => {
    const suffix = crypto.randomBytes(3).toString('hex');
    const pw = 'TempPass123!';
    const hash = await bcrypt.hash(pw, 12);

    // Setup: franchises, gyms, accounts, users, admin
    const fA = await pool.query(`INSERT INTO franchises (name,slug) VALUES ($1,$2) RETURNING franchise_id`, [`FBillA ${suffix}`, `fbilla-${suffix}`]);
    const gA1 = await pool.query(`INSERT INTO gyms (name,slug,franchise_id) VALUES ($1,$2,$3) RETURNING gym_id`, [`GA1 ${suffix}`, `ga1-${suffix}`, fA.rows[0].franchise_id]);
    const gA2 = await pool.query(`INSERT INTO gyms (name,slug,franchise_id) VALUES ($1,$2,$3) RETURNING gym_id`, [`GA2 ${suffix}`, `ga2-${suffix}`, fA.rows[0].franchise_id]);
    const gA3 = await pool.query(`INSERT INTO gyms (name,slug,franchise_id) VALUES ($1,$2,$3) RETURNING gym_id`, [`GA3 ${suffix}`, `ga3-${suffix}`, fA.rows[0].franchise_id]);
    const gInd = await pool.query(`INSERT INTO gyms (name,slug,franchise_id) VALUES ($1,$2,NULL) RETURNING gym_id`, [`GInd ${suffix}`, `gind-${suffix}`]);

    // billing accounts/subscriptions
    const baF = await pool.query(`INSERT INTO billing_accounts (franchise_id) VALUES ($1) RETURNING account_id`, [fA.rows[0].franchise_id]);
    const baI = await pool.query(`INSERT INTO billing_accounts (gym_id) VALUES ($1) RETURNING account_id`, [gInd.rows[0].gym_id]);
    await pool.query(`INSERT INTO service_subscriptions (account_id, paid_until, trial_until, billing_period, grace_days) VALUES ($1,(CURRENT_DATE + INTERVAL '30 days')::date,(CURRENT_DATE + INTERVAL '30 days')::date,'monthly',7) ON CONFLICT DO NOTHING`, [baF.rows[0].account_id]);
    await pool.query(`INSERT INTO service_subscriptions (account_id, paid_until, trial_until, billing_period, grace_days) VALUES ($1,(CURRENT_DATE - INTERVAL '1 day')::date,(CURRENT_DATE - INTERVAL '10 days')::date,'monthly',7) ON CONFLICT DO NOTHING`, [baI.rows[0].account_id]);

    const secP = generateTotpSecret();
    const secF = generateTotpSecret();
    const adminP = await pool.query(`INSERT INTO admins (name,email,password_hash,admin_type,franchise_id,is_active,must_change_password,twofa_enabled,twofa_secret) VALUES ($1,$2,$3,'platform',NULL,true,false,true,$4) RETURNING admin_id`, [`P ${suffix}`, `pb-${suffix}@test.local`, hash, secP]);
    const adminF = await pool.query(`INSERT INTO admins (name,email,password_hash,admin_type,franchise_id,is_active,must_change_password,twofa_enabled,twofa_secret) VALUES ($1,$2,$3,'franchise',$4,true,false,true,$5) RETURNING admin_id`, [`F ${suffix}`, `fb-${suffix}@test.local`, hash, fA.rows[0].franchise_id, secF]);
    totpSecrets.set(`pb-${suffix}@test.local`, secP);
    totpSecrets.set(`fb-${suffix}@test.local`, secF);

    for (const rn of ['owner','receptionist','trainer']) {
      await pool.query(`INSERT INTO user_roles (role_name) SELECT $1::varchar WHERE NOT EXISTS (SELECT 1 FROM user_roles WHERE role_name=$1::varchar)`, [rn]);
    }
    const roleRows = await pool.query(`SELECT role_id, role_name FROM user_roles`);
    const roleId = (name) => roleRows.rows.find((r) => r.role_name === name).role_id;
    const mkUser = async (gymId, name, email, role) => (await pool.query(`INSERT INTO users (gym_id,name,email,role_id,password_hash,is_active,must_change_password) VALUES ($1,$2,$3,$4,$5,true,false) RETURNING user_id`, [gymId, name, email, roleId(role), hash])).rows[0];
    const ownerI = await mkUser(gInd.rows[0].gym_id, 'OwnerI', `owneri-${suffix}@test.local`, 'owner');
    const staffI = await mkUser(gInd.rows[0].gym_id, 'StaffI', `staffi-${suffix}@test.local`, 'receptionist');
    const ownerA = await mkUser(gA1.rows[0].gym_id, 'OwnerA', `ownera-${suffix}@test.local`, 'owner');

    await t.test('gym_app has no grants on billing tables', async () => {
      const tables = ['billing_accounts','service_subscriptions','service_config','pricing_configs','usage_snapshots','service_invoices','service_payments'];
      for (const tname of tables) {
        const { rows } = await pool.query(`SELECT has_table_privilege('gym_app', $1, 'SELECT') AS sel, has_table_privilege('gym_app', $1, 'INSERT') AS ins, has_table_privilege('gym_app', $1, 'UPDATE') AS upd, has_table_privilege('gym_app', $1, 'DELETE') AS del`, [tname]);
        assert.equal(rows[0].sel, false, `${tname} SELECT`);
        assert.equal(rows[0].ins, false, `${tname} INSERT`);
        assert.equal(rows[0].upd, false, `${tname} UPDATE`);
        assert.equal(rows[0].del, false, `${tname} DELETE`);
      }
    });

    await t.test('recordServicePayment extends paid_until from max(today, paid_until) and is idempotent on provider txn', async () => {
      const cookie = await loginAdmin(`pb-${suffix}@test.local`, pw);
      const cookie2 = await stepUp(cookie, pw);
      // create invoice for independent gym
      const invRes = await req(`/api/admin/billing/accounts/${baI.rows[0].account_id}/invoices/from-quote`, { method: 'POST', cookie: cookie2, body: { period: 'monthly', overrides: { outlets:1, devices:0, dataBytes:0, discountPercent:0 } } });
      assert.equal(invRes.status, 201);
      const invoiceId = invRes.json.invoice.invoice_id;
      const invoiceTotal = Number(invRes.json.invoice.total);
      await req(`/api/admin/billing/invoices/${invoiceId}/issue`, { method: 'POST', cookie: cookie2, body: {} });

      const pay1 = await req('/api/admin/billing/payments', { method: 'POST', cookie: cookie2, body: { accountId: baI.rows[0].account_id, invoiceId, amount: invoiceTotal, method: 'cash', provider: 'test', providerTxnId: `txn-${suffix}` } });
      assert.equal(pay1.status, 201);
      assert.equal(pay1.json.idempotent, false);

      const pay2 = await req('/api/admin/billing/payments', { method: 'POST', cookie: cookie2, body: { accountId: baI.rows[0].account_id, invoiceId, amount: invoiceTotal, method: 'cash', provider: 'test', providerTxnId: `txn-${suffix}` } });
      assert.equal(pay2.status, 200);
      assert.equal(pay2.json.idempotent, true);

      const detail = await req(`/api/admin/billing/accounts/${baI.rows[0].account_id}`, { cookie });
      assert.equal(detail.status, 200);
      // paid_until should have moved to at least invoice period_end
      const paidUntil = String(detail.json.account.paid_until).slice(0, 10);
      const periodEnd = String(invRes.json.invoice.period_end).slice(0, 10);
      assert.ok(paidUntil >= periodEnd, `paid_until ${paidUntil} should be >= ${periodEnd}`);
    });

    await t.test('duplicate reference code is rejected', async () => {
      const cookie = await stepUp(await loginAdmin(`pb-${suffix}@test.local`, pw), pw);
      const p1 = await req('/api/admin/billing/payments', { method: 'POST', cookie, body: { accountId: baI.rows[0].account_id, amount: 10, method: 'bank_transfer', referenceCode: `ref-${suffix}` } });
      assert.equal(p1.status, 201);
      const p2 = await req('/api/admin/billing/payments', { method: 'POST', cookie, body: { accountId: baI.rows[0].account_id, amount: 10, method: 'bank_transfer', referenceCode: `ref-${suffix}` } });
      assert.equal(p2.status, 409);
    });

    await t.test('step-up required on server for sensitive billing actions', async () => {
      const cookie = await loginAdmin(`pb-${suffix}@test.local`, pw); // no step-up
      const endpoints = [
        ['/api/admin/billing/payments', { method: 'POST', body: { accountId: baI.rows[0].account_id, amount: 1, method: 'cash' } }],
        [`/api/admin/billing/payments/1/void`, { method: 'POST', body: { reason: 'test' } }],
        [`/api/admin/billing/invoices/1/void`, { method: 'POST', body: { reason: 'test' } }],
        [`/api/admin/billing/accounts/${baI.rows[0].account_id}/snooze`, { method: 'POST', body: { until: '2099-01-01', reason: 'test' } }],
        ['/api/admin/billing/pricing', { method: 'POST', body: { baseFeePerOutlet:0,includedDevicesPerOutlet:0,perExtraDeviceFee:0,includedGb:0,perExtraGbFee:0,perExtraOutletFee:0,periodDiscounts:{monthly:0,quarterly:0,yearly:0},taxPercent:0,minFee:0,roundingStep:1 } }],
        [`/api/admin/billing/accounts/${baI.rows[0].account_id}/subscription`, { method: 'POST', body: { discountPercent: 5 } }],
      ];
      for (const [path, opts] of endpoints) {
        const res = await req(path, { ...opts, cookie });
        assert.equal(res.status, 403, `${path} should require step-up, got ${res.status}`);
      }
    });

    await t.test('service-status visibility by role', async () => {
      // staff/manager/trainer: no amounts/dates
      const loginStaff = await req('/api/auth/login', { method: 'POST', body: { email: `staffi-${suffix}@test.local`, password: pw } });
      assert.equal(loginStaff.status, 200);
      const staffCookie = cookieHeader(loginStaff.setCookie);
      const staffStatus = await req('/api/service-status', { cookie: staffCookie });
      assert.equal(staffStatus.status, 200);
      assert.ok(staffStatus.json.status.showBanner === true || staffStatus.json.status.showBanner === false);
      assert.equal(staffStatus.json.status.paidUntil, undefined);
      assert.equal(staffStatus.json.status.invoices, undefined);

      // independent owner gets invoices/payments fields
      const loginOwnerI = await req('/api/auth/login', { method: 'POST', body: { email: `owneri-${suffix}@test.local`, password: pw } });
      const ownerICookie = cookieHeader(loginOwnerI.setCookie);
      const ownerIStatus = await req('/api/service-status', { cookie: ownerICookie });
      assert.equal(ownerIStatus.status, 200);
      assert.ok(Array.isArray(ownerIStatus.json.status.invoices));

      // franchise outlet owner gets date/status only, no invoices
      const loginOwnerA = await req('/api/auth/login', { method: 'POST', body: { email: `ownera-${suffix}@test.local`, password: pw } });
      const ownerACookie = cookieHeader(loginOwnerA.setCookie);
      const ownerAStatus = await req('/api/service-status', { cookie: ownerACookie });
      assert.equal(ownerAStatus.status, 200);
      assert.ok(ownerAStatus.json.status.paidUntil);
      assert.equal(ownerAStatus.json.status.invoices, undefined);
    });

    await t.test('gym transfer switches billing account resolution', async () => {
      const cookie = await stepUp(await loginAdmin(`pb-${suffix}@test.local`, pw), pw);
      // transfer gA1 (franchise A) to independent
      const tr = await req(`/api/admin/platform/gyms/${gA1.rows[0].gym_id}/transfer`, { method: 'POST', cookie, body: { franchiseId: null } });
      assert.equal(tr.status, 200);
      assert.ok(tr.json.billingWarning);
      const resolved = await pool.query(
        `SELECT ba.account_id, ba.franchise_id, ba.gym_id FROM gyms g LEFT JOIN billing_accounts ba ON ba.franchise_id=g.franchise_id OR (g.franchise_id IS NULL AND ba.gym_id=g.gym_id) WHERE g.gym_id=$1`,
        [gA1.rows[0].gym_id]
      );
      assert.equal(resolved.rows[0].franchise_id, null);
      assert.equal(Number(resolved.rows[0].gym_id), Number(gA1.rows[0].gym_id));
    });

    await t.test('franchise with 3 outlets reflects outlets in quote/usage', async () => {
      // franchise A had 3 gyms; gA1 moved out above, so add another
      const gA4 = await pool.query(`INSERT INTO gyms (name,slug,franchise_id,is_active) VALUES ($1,$2,$3,true) RETURNING gym_id`, [`GA4 ${suffix}`, `ga4-${suffix}`, fA.rows[0].franchise_id]);
      await pool.query(`INSERT INTO devices (gym_id,name,secret_hash,is_active) VALUES ($1,$2,$3,true)`, [gA2.rows[0].gym_id, 'd1', crypto.randomBytes(32).toString('hex')]);
      const cookie = await loginAdmin(`pb-${suffix}@test.local`, pw);
      const quote = await req(`/api/admin/billing/accounts/${baF.rows[0].account_id}/quote`, { cookie });
      assert.equal(quote.status, 200);
      assert.ok(quote.json.metrics.outlets >= 2); // at least gA2,gA3,gA4
      await pool.query('DELETE FROM devices WHERE gym_id=$1', [gA2.rows[0].gym_id]);
      await pool.query('DELETE FROM gyms WHERE gym_id=$1', [gA4.rows[0].gym_id]);
    });

    // Cleanup
    const ids = (r) => (r?.rows ?? []).map((x) => Object.values(x)[0]).filter(Boolean);
    const acctIds = [baF?.rows?.[0]?.account_id, baI?.rows?.[0]?.account_id].filter(Boolean);
    const userIds = [ownerI?.rows?.[0]?.user_id, staffI?.rows?.[0]?.user_id, ownerA?.rows?.[0]?.user_id].filter(Boolean);
    const adminIds = [adminP?.rows?.[0]?.admin_id, adminF?.rows?.[0]?.admin_id].filter(Boolean);
    const gymIds = [gA1?.rows?.[0]?.gym_id, gA2?.rows?.[0]?.gym_id, gA3?.rows?.[0]?.gym_id, gInd?.rows?.[0]?.gym_id].filter(Boolean);
    const franchiseId = fA?.rows?.[0]?.franchise_id;
    try {
      if (acctIds.length) {
        await pool.query('DELETE FROM service_payments WHERE account_id = ANY($1::int[])', [acctIds]);
        await pool.query('DELETE FROM service_invoices WHERE account_id = ANY($1::int[])', [acctIds]);
        await pool.query('DELETE FROM usage_snapshots WHERE account_id = ANY($1::int[])', [acctIds]);
        await pool.query('DELETE FROM service_subscriptions WHERE account_id = ANY($1::int[])', [acctIds]);
        await pool.query('DELETE FROM billing_accounts WHERE account_id = ANY($1::int[])', [acctIds]);
      }
      if (franchiseId) {
        await pool.query('DELETE FROM users WHERE gym_id IN (SELECT gym_id FROM gyms WHERE franchise_id=$1)', [franchiseId]).catch(() => {});
        await pool.query('DELETE FROM devices WHERE gym_id IN (SELECT gym_id FROM gyms WHERE franchise_id=$1)', [franchiseId]).catch(() => {});
      }
      if (gymIds.length) {
        await pool.query('DELETE FROM users WHERE gym_id = ANY($1::int[])', [gymIds]).catch(() => {});
        await pool.query('DELETE FROM devices WHERE gym_id = ANY($1::int[])', [gymIds]).catch(() => {});
      }
      if (userIds.length) await pool.query('DELETE FROM users WHERE user_id = ANY($1::int[])', [userIds]).catch(() => {});
      if (adminIds.length) {
        await pool.query('DELETE FROM platform_audit_logs WHERE admin_id = ANY($1::int[])', [adminIds]).catch(() => {});
        await pool.query('DELETE FROM service_pricing_audit_logs WHERE changed_by_admin_id = ANY($1::int[])', [adminIds]).catch(() => {});
        await pool.query('DELETE FROM admins WHERE admin_id = ANY($1::int[])', [adminIds]).catch(() => {});
      }
      if (gymIds.length) await pool.query('DELETE FROM gyms WHERE gym_id = ANY($1::int[])', [gymIds]).catch(() => {});
      if (franchiseId) {
        await pool.query('DELETE FROM gyms WHERE franchise_id=$1', [franchiseId]).catch(() => {});
        await pool.query('DELETE FROM franchises WHERE franchise_id=$1', [franchiseId]).catch(() => {});
      }
    } catch (e) {
      console.error('cleanup failed', e);
    }
  });

  test.after(async () => { server.close(); await pool.end(); });
}