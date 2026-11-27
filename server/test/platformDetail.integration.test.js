import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';

const hasDb = Boolean(process.env.TEST_DATABASE_URL) && Boolean(process.env.JWT_SECRET);
const testFn = hasDb ? test : test.skip;

testFn('platform detail endpoints', async (t) => {
  process.env.NODE_ENV = 'test';
  const { default: app } = await import('../src/app.js');
  const { pool } = await import('../src/db/pool.js');
  const { generateTotpSecret, totpCode } = await import('../src/utils/totp.js');
  const bcrypt = (await import('bcryptjs')).default;
  const server = app.listen(0);
  await new Promise((r) => server.once('listening', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  async function req(path, { method = 'GET', body, cookie } = {}) {
    const res = await fetch(`${base}${path}`, { method, headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) }, body: body ? JSON.stringify(body) : undefined });
    const text = await res.text(); let json; try { json = text ? JSON.parse(text) : null; } catch { json = text; }
    return { status: res.status, json, setCookie: res.headers.getSetCookie?.() ?? [] };
  }
  function cookieHeader(setCookie) { return (setCookie || []).map((c) => c.split(';')[0]).join('; '); }
  const suffix = crypto.randomBytes(3).toString('hex');
  const hash = await bcrypt.hash('TempPass123!', 12);
  const secP = generateTotpSecret(), secF = generateTotpSecret();
  const f = await pool.query(`INSERT INTO franchises (name,slug) VALUES ($1,$2) RETURNING franchise_id`, [`PD ${suffix}`, `pd-${suffix}`]);
  const g = await pool.query(`INSERT INTO gyms (name,slug,franchise_id) VALUES ($1,$2,$3) RETURNING gym_id`, [`PG ${suffix}`, `pg-${suffix}`, f.rows[0].franchise_id]);
  const gi = await pool.query(`INSERT INTO gyms (name,slug,franchise_id) VALUES ($1,$2,NULL) RETURNING gym_id`, [`PI ${suffix}`, `pi-${suffix}`]);
  await pool.query(`INSERT INTO billing_accounts (franchise_id) VALUES ($1) ON CONFLICT DO NOTHING`, [f.rows[0].franchise_id]);
  await pool.query(`INSERT INTO billing_accounts (gym_id) VALUES ($1) ON CONFLICT DO NOTHING`, [gi.rows[0].gym_id]);
  const adminP = await pool.query(`INSERT INTO admins (name,email,password_hash,admin_type,is_active,must_change_password,twofa_enabled,twofa_secret) VALUES ($1,$2,$3,'platform',true,false,true,$4) RETURNING admin_id`, [`P ${suffix}`, `ppd-${suffix}@t.local`, hash, secP]);
  const adminF = await pool.query(`INSERT INTO admins (name,email,password_hash,admin_type,franchise_id,is_active,must_change_password,twofa_enabled,twofa_secret) VALUES ($1,$2,$3,'franchise',$4,true,false,true,$5) RETURNING admin_id`, [`F ${suffix}`, `fpd-${suffix}@t.local`, hash, f.rows[0].franchise_id, secF]);
  async function loginAdmin(email, secret) { const r = await req('/api/admin/auth/login', { method: 'POST', body: { email, password: 'TempPass123!', totp: totpCode(secret) } }); assert.equal(r.status, 200); return cookieHeader(r.setCookie); }
  const cp = await loginAdmin(`ppd-${suffix}@t.local`, secP);
  const cf = await loginAdmin(`fpd-${suffix}@t.local`, secF);

  await t.test('franchise detail returns shape and franchise gyms', async () => {
    const r = await req(`/api/admin/platform/franchises/${f.rows[0].franchise_id}/detail`, { cookie: cp });
    assert.equal(r.status, 200);
    assert.equal(r.json.franchise.franchise_id, f.rows[0].franchise_id);
    assert.ok(Array.isArray(r.json.gyms));
    assert.ok(Array.isArray(r.json.admins));
    assert.ok('billing' in r.json);
  });
  await t.test('independent gym detail returns shape', async () => {
    const r = await req(`/api/admin/platform/gyms/${gi.rows[0].gym_id}/detail`, { cookie: cp });
    assert.equal(r.status, 200);
    assert.equal(r.json.independent, true);
    assert.equal(r.json.gym.gym_id, gi.rows[0].gym_id);
    assert.ok('billing' in r.json);
  });
  await t.test('franchise admin gets 403 on platform detail endpoints', async () => {
    const r1 = await req(`/api/admin/platform/franchises/${f.rows[0].franchise_id}/detail`, { cookie: cf });
    const r2 = await req(`/api/admin/platform/gyms/${gi.rows[0].gym_id}/detail`, { cookie: cf });
    assert.equal(r1.status, 403);
    assert.equal(r2.status, 403);
  });

  try {
    await pool.query('DELETE FROM billing_accounts WHERE franchise_id=$1 OR gym_id=$2', [f.rows[0].franchise_id, gi.rows[0].gym_id]);
    await pool.query('DELETE FROM admins WHERE admin_id = ANY($1::int[])', [[adminP.rows[0].admin_id, adminF.rows[0].admin_id]]);
    await pool.query('DELETE FROM gyms WHERE gym_id = ANY($1::int[])', [[g.rows[0].gym_id, gi.rows[0].gym_id]]);
    await pool.query('DELETE FROM franchises WHERE franchise_id=$1', [f.rows[0].franchise_id]);
  } catch {}
  server.close(); await pool.end();
});
