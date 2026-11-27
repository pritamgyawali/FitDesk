import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';

const dbUrl = process.env.TEST_DATABASE_URL;
if (!dbUrl) {
  test('admin integration tests (skipped - set TEST_DATABASE_URL)', { skip: 'TEST_DATABASE_URL not set' }, () => {});
} else {
  process.env.DATABASE_URL = dbUrl;
  process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret';
  process.env.NODE_ENV = 'test';

  const { default: app } = await import('../src/app.js');
  const { pool } = await import('../src/db/pool.js');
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

  test('admin integration smoke', async (t) => {
    // This is a scaffold: create minimal data directly for isolation checks.
    const suffix = crypto.randomBytes(3).toString('hex');
    const pwHash = '$2a$12$YVw3w0hR2o5D5x7oR8T7Ue6m9xN4gqYd2f5b6q7Qv1b2n3m4k5l6S'; // not used for login

    const fA = await pool.query(`INSERT INTO franchises (name, slug) VALUES ($1,$2) RETURNING franchise_id`, [`FA ${suffix}`, `fa-${suffix}`]);
    const fB = await pool.query(`INSERT INTO franchises (name, slug) VALUES ($1,$2) RETURNING franchise_id`, [`FB ${suffix}`, `fb-${suffix}`]);
    const gA = await pool.query(`INSERT INTO gyms (name, slug, franchise_id) VALUES ($1,$2,$3) RETURNING gym_id`, [`GA ${suffix}`, `ga-${suffix}`, fA.rows[0].franchise_id]);
    const gB = await pool.query(`INSERT INTO gyms (name, slug, franchise_id) VALUES ($1,$2,$3) RETURNING gym_id`, [`GB ${suffix}`, `gb-${suffix}`, fB.rows[0].franchise_id]);
    const gI = await pool.query(`INSERT INTO gyms (name, slug, franchise_id) VALUES ($1,$2,NULL) RETURNING gym_id`, [`GI ${suffix}`, `gi-${suffix}`]);

    const adminPw = 'TempPass123!';
    const hash = await (await import('bcryptjs')).default.hash(adminPw, 12);
    const totpSecretA = generateTotpSecret();
    const totpSecretP = generateTotpSecret();
    const adminA = await pool.query(`INSERT INTO admins (name,email,password_hash,admin_type,franchise_id,is_active,must_change_password,twofa_enabled,twofa_secret) VALUES ($1,$2,$3,'franchise',$4,true,false,true,$5) RETURNING admin_id`, [`AdminA ${suffix}`, `admina-${suffix}@test.local`, hash, fA.rows[0].franchise_id, totpSecretA]);
    const adminP = await pool.query(`INSERT INTO admins (name,email,password_hash,admin_type,franchise_id,is_active,must_change_password,twofa_enabled,twofa_secret) VALUES ($1,$2,$3,'platform',NULL,true,false,true,$4) RETURNING admin_id`, [`AdminP ${suffix}`, `adminp-${suffix}@test.local`, hash, totpSecretP]);

    await t.test('franchise admin cannot access other franchise or independent gym (forged X-Gym-Id)', async () => {
      const login = await req('/api/admin/auth/login', { method: 'POST', body: { email: `admina-${suffix}@test.local`, password: adminPw, totp: totpCode(totpSecretA) } });
      assert.equal(login.status, 200);
      const cookie = cookieHeader(login.setCookie);
      const ok = await req('/api/admin/overview', { cookie, headers: { 'X-Gym-Id': String(gA.rows[0].gym_id) } });
      assert.equal(ok.status, 200);
      const badB = await req('/api/admin/overview', { cookie, headers: { 'X-Gym-Id': String(gB.rows[0].gym_id) } });
      assert.equal(badB.status, 403);
      const badI = await req('/api/admin/overview', { cookie, headers: { 'X-Gym-Id': String(gI.rows[0].gym_id) } });
      assert.equal(badI.status, 403);
    });

    await t.test('platform admin can access any gym', async () => {
      const login = await req('/api/admin/auth/login', { method: 'POST', body: { email: `adminp-${suffix}@test.local`, password: adminPw, totp: totpCode(totpSecretP) } });
      assert.equal(login.status, 200);
      const cookie = cookieHeader(login.setCookie);
      for (const g of [gA, gB, gI]) {
        const res = await req('/api/admin/overview', { cookie, headers: { 'X-Gym-Id': String(g.rows[0].gym_id) } });
        assert.equal(res.status, 200);
      }
    });

    await t.test('transfer gym removes old franchise admin access on next request', async () => {
      const loginA = await req('/api/admin/auth/login', { method: 'POST', body: { email: `admina-${suffix}@test.local`, password: adminPw, totp: totpCode(totpSecretA) } });
      const loginP = await req('/api/admin/auth/login', { method: 'POST', body: { email: `adminp-${suffix}@test.local`, password: adminPw, totp: totpCode(totpSecretP) } });
      const cookieA = cookieHeader(loginA.setCookie);
      const cookieP = cookieHeader(loginP.setCookie);
      const before = await req('/api/admin/overview', { cookie: cookieA, headers: { 'X-Gym-Id': String(gA.rows[0].gym_id) } });
      assert.equal(before.status, 200);
      // step-up for platform
      const step = await req('/api/admin/auth/step-up', { method: 'POST', cookie: cookieP, body: { password: adminPw } });
      assert.equal(step.status, 200);
      const cookieP2 = [cookieP, cookieHeader(step.setCookie)].filter(Boolean).join('; ');
      const transfer = await req(`/api/admin/platform/gyms/${gA.rows[0].gym_id}/transfer`, { method: 'POST', cookie: cookieP2, body: { franchiseId: fB.rows[0].franchise_id } });
      assert.equal(transfer.status, 200);
      const after = await req('/api/admin/overview', { cookie: cookieA, headers: { 'X-Gym-Id': String(gA.rows[0].gym_id) } });
      assert.equal(after.status, 403);
    });

    // Cleanup
    await pool.query('DELETE FROM platform_audit_logs WHERE admin_id = ANY($1::int[])', [[adminA.rows[0].admin_id, adminP.rows[0].admin_id]]);
    await pool.query('DELETE FROM admins WHERE admin_id = ANY($1::int[])', [[adminA.rows[0].admin_id, adminP.rows[0].admin_id]]);
    await pool.query('DELETE FROM gyms WHERE gym_id = ANY($1::int[])', [[gA.rows[0].gym_id, gB.rows[0].gym_id, gI.rows[0].gym_id]]);
    await pool.query('DELETE FROM franchises WHERE franchise_id = ANY($1::int[])', [[fA.rows[0].franchise_id, fB.rows[0].franchise_id]]);
  });

  test.after(async () => { server.close(); await pool.end(); });
}