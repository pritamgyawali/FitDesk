import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';

const hasDb = Boolean(process.env.TEST_DATABASE_URL) && Boolean(process.env.JWT_SECRET);
const testFn = hasDb ? test : test.skip;

testFn('device permissions', async (t) => {
  process.env.NODE_ENV = 'test';
  const { default: app } = await import('../src/app.js');
  const { pool } = await import('../src/db/pool.js');
  const { generateTotpSecret, totpCode } = await import('../src/utils/totp.js');
  const bcrypt = (await import('bcryptjs')).default;
  const server = app.listen(0);
  await new Promise((r) => server.once('listening', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  async function req(path, { method = 'GET', body, cookie, headers = {} } = {}) {
    const res = await fetch(`${base}${path}`, { method, headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}), ...headers }, body: body ? JSON.stringify(body) : undefined });
    const text = await res.text(); let json; try { json = text ? JSON.parse(text) : null; } catch { json = text; }
    return { status: res.status, json, setCookie: res.headers.getSetCookie?.() ?? [] };
  }
  function cookieHeader(setCookie) { return (setCookie || []).map((c) => c.split(';')[0]).join('; '); }
  const suffix = crypto.randomBytes(3).toString('hex');
  const hash = await bcrypt.hash('TempPass123!', 12);
  const secP = generateTotpSecret(), secF = generateTotpSecret();
  const f1 = await pool.query(`INSERT INTO franchises (name,slug) VALUES ($1,$2) RETURNING franchise_id`, [`DF1 ${suffix}`, `df1-${suffix}`]);
  const f2 = await pool.query(`INSERT INTO franchises (name,slug) VALUES ($1,$2) RETURNING franchise_id`, [`DF2 ${suffix}`, `df2-${suffix}`]);
  const g1 = await pool.query(`INSERT INTO gyms (name,slug,franchise_id) VALUES ($1,$2,$3) RETURNING gym_id`, [`DG1 ${suffix}`, `dg1-${suffix}`, f1.rows[0].franchise_id]);
  const g2 = await pool.query(`INSERT INTO gyms (name,slug,franchise_id) VALUES ($1,$2,$3) RETURNING gym_id`, [`DG2 ${suffix}`, `dg2-${suffix}`, f2.rows[0].franchise_id]);
  const gi = await pool.query(`INSERT INTO gyms (name,slug,franchise_id) VALUES ($1,$2,NULL) RETURNING gym_id`, [`DGI ${suffix}`, `dgi-${suffix}`]);
  const adminP = await pool.query(`INSERT INTO admins (name,email,password_hash,admin_type,is_active,must_change_password,twofa_enabled,twofa_secret) VALUES ($1,$2,$3,'platform',true,false,true,$4) RETURNING admin_id`, [`P ${suffix}`, `pdp-${suffix}@t.local`, hash, secP]);
  const adminF = await pool.query(`INSERT INTO admins (name,email,password_hash,admin_type,franchise_id,is_active,must_change_password,twofa_enabled,twofa_secret) VALUES ($1,$2,$3,'franchise',$4,true,false,true,$5) RETURNING admin_id`, [`F ${suffix}`, `fdp-${suffix}@t.local`, hash, f1.rows[0].franchise_id, secF]);
  const role = await pool.query(`SELECT role_id FROM user_roles WHERE role_name='owner' LIMIT 1`);
  const owner = await pool.query(`INSERT INTO users (gym_id,role_id,name,email,password_hash,is_active,must_change_password) VALUES ($1,$2,$3,$4,$5,true,false) RETURNING user_id`, [g1.rows[0].gym_id, role.rows[0].role_id, 'O', `odp-${suffix}@t.local`, hash]);
  async function loginAdmin(email, secret) { const r = await req('/api/admin/auth/login', { method: 'POST', body: { email, password: 'TempPass123!', totp: totpCode(secret) } }); assert.equal(r.status, 200); return cookieHeader(r.setCookie); }
  async function stepUp(cookie) { const r = await req('/api/admin/auth/step-up', { method: 'POST', cookie, body: { password: 'TempPass123!' } }); assert.equal(r.status, 200); return [cookie, cookieHeader(r.setCookie)].filter(Boolean).join('; '); }
  async function loginOwner() { const r = await req('/api/auth/login', { method: 'POST', body: { email: `odp-${suffix}@t.local`, password: 'TempPass123!' } }); assert.equal(r.status, 200); return cookieHeader(r.setCookie); }
  const cp = await loginAdmin(`pdp-${suffix}@t.local`, secP);
  const cf = await loginAdmin(`fdp-${suffix}@t.local`, secF);
  const co = await loginOwner();

  // platform creates devices
  const cp2 = await stepUp(cp);
  const d1 = await req('/api/admin/devices', { method: 'POST', cookie: cp2, headers: { 'X-Gym-Id': String(g1.rows[0].gym_id) }, body: { name: 'D1' } });
  assert.equal(d1.status, 201);
  const deviceId = d1.json.device.device_id;
  const d2 = await req('/api/admin/devices', { method: 'POST', cookie: cp2, headers: { 'X-Gym-Id': String(g2.rows[0].gym_id) }, body: { name: 'D2' } });
  const dInd = await req('/api/admin/devices', { method: 'POST', cookie: cp2, headers: { 'X-Gym-Id': String(gi.rows[0].gym_id) }, body: { name: 'DI' } });
  assert.equal(d2.status, 201); assert.equal(dInd.status, 201);

  await t.test('franchise admin gets 403 on create and regenerate', async () => {
    const c = await req('/api/admin/devices', { method: 'POST', cookie: cf, headers: { 'X-Gym-Id': String(g1.rows[0].gym_id) }, body: { name: 'Nope' } });
    assert.equal(c.status, 403);
    const r = await req(`/api/admin/devices/${deviceId}/regenerate-secret`, { method: 'POST', cookie: cf, headers: { 'X-Gym-Id': String(g1.rows[0].gym_id) }, body: {} });
    assert.equal(r.status, 403);
  });

  await t.test('franchise admin can rename and toggle active in own franchise', async () => {
    const rn = await req(`/api/admin/devices/${deviceId}`, { method: 'PATCH', cookie: cf, headers: { 'X-Gym-Id': String(g1.rows[0].gym_id) }, body: { name: 'Renamed' } });
    assert.equal(rn.status, 200);
    assert.equal(rn.json.device.name, 'Renamed');
    const tg = await req(`/api/admin/devices/${deviceId}`, { method: 'PATCH', cookie: cf, headers: { 'X-Gym-Id': String(g1.rows[0].gym_id) }, body: { isActive: false } });
    assert.equal(tg.status, 200);
    assert.equal(tg.json.device.is_active, false);
  });

  await t.test('franchise admin gets 403/404 for other franchise or independent gym device', async () => {
    const r2 = await req(`/api/admin/devices/${d2.json.device.device_id}`, { method: 'PATCH', cookie: cf, headers: { 'X-Gym-Id': String(g2.rows[0].gym_id) }, body: { name: 'X' } });
    assert.ok([403, 404].includes(r2.status));
    const ri = await req(`/api/admin/devices/${dInd.json.device.device_id}`, { method: 'PATCH', cookie: cf, headers: { 'X-Gym-Id': String(gi.rows[0].gym_id) }, body: { name: 'X' } });
    assert.ok([403, 404].includes(ri.status));
  });

  await t.test('gym roles cannot change devices', async () => {
    const r = await req(`/api/admin/devices/${deviceId}`, { method: 'PATCH', cookie: co, headers: { 'X-Gym-Id': String(g1.rows[0].gym_id) }, body: { name: 'X' } });
    assert.ok([401, 403, 404].includes(r.status));
  });

  try {
    await pool.query('DELETE FROM audit_logs WHERE table_name=\'devices\' AND record_pk = ANY($1::text[])', [[String(deviceId), String(d2.json.device.device_id), String(dInd.json.device.device_id)]]);
    await pool.query('DELETE FROM devices WHERE device_id = ANY($1::int[])', [[deviceId, d2.json.device.device_id, dInd.json.device.device_id]]);
    await pool.query('DELETE FROM users WHERE user_id=$1', [owner.rows[0].user_id]);
    await pool.query('DELETE FROM admins WHERE admin_id = ANY($1::int[])', [[adminP.rows[0].admin_id, adminF.rows[0].admin_id]]);
    await pool.query('DELETE FROM gyms WHERE gym_id = ANY($1::int[])', [[g1.rows[0].gym_id, g2.rows[0].gym_id, gi.rows[0].gym_id]]);
    await pool.query('DELETE FROM franchises WHERE franchise_id = ANY($1::int[])', [[f1.rows[0].franchise_id, f2.rows[0].franchise_id]]);
  } catch {}
  server.close(); await pool.end();
});
