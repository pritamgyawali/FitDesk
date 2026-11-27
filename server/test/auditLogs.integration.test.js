import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';

const hasDb = Boolean(process.env.TEST_DATABASE_URL) && Boolean(process.env.JWT_SECRET);
const testFn = hasDb ? test : test.skip;

testFn('audit log endpoints', async (t) => {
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
  const secP = generateTotpSecret(); const secF = generateTotpSecret();
  const f = await pool.query(`INSERT INTO franchises (name,slug) VALUES ($1,$2) RETURNING franchise_id`, [`AF ${suffix}`, `af-${suffix}`]);
  const g = await pool.query(`INSERT INTO gyms (name,slug,franchise_id) VALUES ($1,$2,$3) RETURNING gym_id`, [`AG ${suffix}`, `ag-${suffix}`, f.rows[0].franchise_id]);
  const role = await pool.query(`SELECT role_id FROM user_roles WHERE role_name='owner' LIMIT 1`);
  const owner = await pool.query(`INSERT INTO users (gym_id,role_id,name,email,password_hash,is_active,must_change_password) VALUES ($1,$2,$3,$4,$5,true,false) RETURNING user_id`, [g.rows[0].gym_id, role.rows[0].role_id, 'O', `o-${suffix}@t.local`, hash]);
  await pool.query(`INSERT INTO audit_logs (gym_id,user_id,table_name,record_pk,action,new_value) VALUES ($1,$2,'members','1','create',$3)`, [g.rows[0].gym_id, owner.rows[0].user_id, JSON.stringify({ x: 1 })]);
  await pool.query(`INSERT INTO platform_audit_logs (admin_id,action,target_type,target_id,details,ip) VALUES (NULL,'test','gym',$1,$2,'127.0.0.1')`, [String(g.rows[0].gym_id), JSON.stringify({ ok: true })]);
  const adminP = await pool.query(`INSERT INTO admins (name,email,password_hash,admin_type,is_active,must_change_password,twofa_enabled,twofa_secret) VALUES ($1,$2,$3,'platform',true,false,true,$4) RETURNING admin_id`, [`P ${suffix}`, `p-${suffix}@t.local`, hash, secP]);
  const adminF = await pool.query(`INSERT INTO admins (name,email,password_hash,admin_type,franchise_id,is_active,must_change_password,twofa_enabled,twofa_secret) VALUES ($1,$2,$3,'franchise',$4,true,false,true,$5) RETURNING admin_id`, [`F ${suffix}`, `f-${suffix}@t.local`, hash, f.rows[0].franchise_id, secF]);
  async function loginAdmin(email, secret) { const r = await req('/api/admin/auth/login', { method: 'POST', body: { email, password: 'TempPass123!', totp: totpCode(secret) } }); assert.equal(r.status, 200); return cookieHeader(r.setCookie); }
  async function loginOwner() { const r = await req('/api/auth/login', { method: 'POST', body: { email: `o-${suffix}@t.local`, password: 'TempPass123!' } }); assert.equal(r.status, 200); return cookieHeader(r.setCookie); }
  const cp = await loginAdmin(`p-${suffix}@t.local`, secP);
  const cf = await loginAdmin(`f-${suffix}@t.local`, secF);
  const co = await loginOwner();

  await t.test('platform admin can read platform audit logs', async () => {
    const r = await req('/api/admin/platform/audit-logs', { cookie: cp });
    assert.equal(r.status, 200);
    assert.ok(Array.isArray(r.json.logs));
  });
  await t.test('platform admin can read gym audit logs with X-Gym-Id', async () => {
    const r = await req('/api/admin/audit-logs', { cookie: cp, headers: { 'X-Gym-Id': String(g.rows[0].gym_id) } });
    assert.equal(r.status, 200);
    assert.ok(Array.isArray(r.json.logs));
  });
  await t.test('franchise admin can read gym audit logs for own franchise gym', async () => {
    const r = await req('/api/admin/audit-logs', { cookie: cf, headers: { 'X-Gym-Id': String(g.rows[0].gym_id) } });
    assert.equal(r.status, 200);
    assert.ok(Array.isArray(r.json.logs));
  });
  await t.test('owner can read own gym audit logs', async () => {
    const r = await req('/api/audit-logs', { cookie: co });
    assert.equal(r.status, 200);
    assert.ok(Array.isArray(r.json.logs));
    assert.ok(r.json.logs.some((l) => l.action === 'create'));
  });

  try {
    await pool.query('DELETE FROM platform_audit_logs WHERE target_id=$1 AND target_type=\'gym\'', [String(g.rows[0].gym_id)]);
    await pool.query('DELETE FROM audit_logs WHERE gym_id=$1', [g.rows[0].gym_id]);
    await pool.query('DELETE FROM users WHERE user_id=$1', [owner.rows[0].user_id]);
    await pool.query('DELETE FROM admins WHERE admin_id = ANY($1::int[])', [[adminP.rows[0].admin_id, adminF.rows[0].admin_id]]);
    await pool.query('DELETE FROM gyms WHERE gym_id=$1', [g.rows[0].gym_id]);
    await pool.query('DELETE FROM franchises WHERE franchise_id=$1', [f.rows[0].franchise_id]);
  } catch {}
  server.close(); await pool.end();
});
