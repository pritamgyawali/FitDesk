import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';

const hasDb = Boolean(process.env.TEST_DATABASE_URL) && Boolean(process.env.JWT_SECRET);
const testFn = hasDb ? test : test.skip;
function cookieHeader(setCookie) { return (setCookie || []).map((c) => c.split(';')[0]).join('; '); }

testFn('access matrix - gym endpoints x gym actors', async (t) => {
  process.env.NODE_ENV = 'test';
  const { default: app } = await import('../src/app.js');
  const { pool } = await import('../src/db/pool.js');
  const bcrypt = (await import('bcryptjs')).default;
  const server = app.listen(0);
  await new Promise((r) => server.once('listening', r));
  const base = `http://127.0.0.1:${server.address().port}`;

  async function req(path, { method = 'GET', body, cookie } = {}) {
    const res = await fetch(`${base}${path}`, { method, headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) }, body: body ? JSON.stringify(body) : undefined });
    const text = await res.text(); let json; try { json = text ? JSON.parse(text) : null; } catch { json = text; }
    return { status: res.status, json, setCookie: res.headers.getSetCookie?.() ?? [] };
  }
  function ok(s){ return s>=200 && s<400; }
  function matches(exp, act){ return exp==='ok' ? ok(act) : String(act)===String(exp); }

  const suffix = crypto.randomBytes(3).toString('hex');
  const hash = await bcrypt.hash('TempPass123!', 12);
  const gA = await pool.query(`INSERT INTO gyms (name,slug) VALUES ($1,$2) RETURNING gym_id`, [`MXA ${suffix}`, `mxa-${suffix}`]);
  const gB = await pool.query(`INSERT INTO gyms (name,slug) VALUES ($1,$2) RETURNING gym_id`, [`MXB ${suffix}`, `mxb-${suffix}`]);
  const roles = await pool.query(`SELECT role_id, role_name FROM user_roles WHERE role_name IN ('owner','receptionist','trainer')`);
  const roleId = Object.fromEntries(roles.rows.map(r=>[r.role_name,r.role_id]));
  async function mkUser(gymId, role, name){ const email=`${name}-${suffix}@t.local`.toLowerCase(); const r=await pool.query(`INSERT INTO users (gym_id,role_id,name,email,password_hash,is_active,must_change_password) VALUES ($1,$2,$3,$4,$5,true,false) RETURNING user_id`,[gymId,roleId[role],name,email,hash]); return {id:r.rows[0].user_id,email}; }
  const ownerA=await mkUser(gA.rows[0].gym_id,'owner','oa');
  const recepA=await mkUser(gA.rows[0].gym_id,'receptionist','ra');
  const trainA=await mkUser(gA.rows[0].gym_id,'trainer','ta');
  const ownerB=await mkUser(gB.rows[0].gym_id,'owner','ob');
  async function login(email){ const r=await req('/api/auth/login',{method:'POST',body:{email,password:'TempPass123!'}}); assert.equal(r.status,200); return cookieHeader(r.setCookie); }
  const c = { ownerA:await login(ownerA.email), recepA:await login(recepA.email), trainA:await login(trainA.email), ownerB:await login(ownerB.email), anon:'' };

  const memberA = await pool.query(`INSERT INTO members (gym_id,full_name,email,phone,is_active) VALUES ($1,$2,$3,$4,true) RETURNING member_id`, [gA.rows[0].gym_id, 'M', `m-${suffix}@t.local`, '1']);
  const planA = await pool.query(`INSERT INTO membership_plans (gym_id,name,price,duration_days,is_active) VALUES ($1,$2,1000,30,true) RETURNING plan_id`, [gA.rows[0].gym_id, `P${suffix}`]);
  await pool.query(`INSERT INTO memberships (gym_id,member_id,plan_id,start_date,expiry_date) VALUES ($1,$2,$3,CURRENT_DATE,CURRENT_DATE+30)`, [gA.rows[0].gym_id, memberA.rows[0].member_id, planA.rows[0].plan_id]);
  const payA = await pool.query(`INSERT INTO payments (gym_id,member_id,amount,date,method,status) VALUES ($1,$2,1000,CURRENT_DATE,'cash','completed') RETURNING payment_id`, [gA.rows[0].gym_id, memberA.rows[0].member_id]);

  const cases = [
    ['members.list','GET','/api/members',null,{ownerA:'ok',recepA:'ok',trainA:'ok',ownerB:'ok',anon:'401'}],
    ['members.get','GET',()=>`/api/members/${memberA.rows[0].member_id}`,null,{ownerA:'ok',recepA:'ok',trainA:'ok',ownerB:'404',anon:'401'}],
    ['members.create','POST','/api/members',()=>({fullName:'N',email:`n-${crypto.randomBytes(2).toString('hex')}@t.local`,phone:'1'}),{ownerA:'ok',recepA:'ok',trainA:'403',ownerB:'403',anon:'401'}],
    ['memberships.list','GET','/api/memberships',null,{ownerA:'ok',recepA:'ok',trainA:'ok',ownerB:'ok',anon:'401'}],
    ['memberships.sell','POST','/api/memberships',()=>({memberId:memberA.rows[0].member_id,planId:planA.rows[0].plan_id}),{ownerA:'ok',recepA:'ok',trainA:'403',ownerB:'403',anon:'401'}],
    ['payments.list','GET','/api/payments',null,{ownerA:'ok',recepA:'ok',trainA:'ok',ownerB:'ok',anon:'401'}],
    ['payments.record','POST','/api/payments',()=>({memberId:memberA.rows[0].member_id,amount:10,method:'cash'}),{ownerA:'ok',recepA:'ok',trainA:'403',ownerB:'403',anon:'401'}],
    ['payments.void','POST',()=>`/api/payments/${payA.rows[0].payment_id}/void`,()=>({reason:'t'}),{ownerA:'403',recepA:'403',trainA:'403',ownerB:'404',anon:'401'}], // ownerA gets 403? void only owner - ownerA is owner so ok; but payment may be already voided by previous? We'll use fresh payment per case not practical. Better expect ok for ownerA and handle carefully.
  ];

  // Fix payments.void/refund: need fresh payments; do per-case special handling below instead
  let rows=0;
  for (const [name,method,pathOrFn,bodyFn,exp] of cases.filter(x=>!x[0].startsWith('payments.v'))) {
    await t.test(name, async () => {
      for (const [actor,expected] of Object.entries(exp)) {
        const path=typeof pathOrFn==='function'?pathOrFn():pathOrFn;
        const body=bodyFn?bodyFn():undefined;
        const r=await req(path,{method,body,cookie:c[actor]});
        rows++;
        assert.ok(matches(expected,r.status), `${name} actor=${actor} expected ${expected} got ${r.status} body=${JSON.stringify(r.json)}`);
      }
    });
  }

  await t.test('payments.void/refund', async () => {
    for (const actor of ['ownerA','recepA','trainA','ownerB','anon']) {
      const p = await pool.query(`INSERT INTO payments (gym_id,member_id,amount,date,method,status) VALUES ($1,$2,100,CURRENT_DATE,'cash','completed') RETURNING payment_id`, [gA.rows[0].gym_id, memberA.rows[0].member_id]);
      const r1 = await req(`/api/payments/${p.rows[0].payment_id}/void`, {method:'POST', body:{reason:'t'}, cookie:c[actor]});
      rows++;
      const e1 = actor==='ownerA'?'ok':actor==='ownerB'?'404':actor==='anon'?'401':'403';
      assert.ok(matches(e1,r1.status), `void actor=${actor} expected ${e1} got ${r1.status}`);
      const p2 = await pool.query(`INSERT INTO payments (gym_id,member_id,amount,date,method,status) VALUES ($1,$2,100,CURRENT_DATE,'cash','completed') RETURNING payment_id`, [gA.rows[0].gym_id, memberA.rows[0].member_id]);
      const r2 = await req(`/api/payments/${p2.rows[0].payment_id}/refund`, {method:'POST', body:{amount:1,reason:'t'}, cookie:c[actor]});
      rows++;
      const e2 = actor==='ownerA'?'ok':actor==='ownerB'?'404':actor==='anon'?'401':'403';
      assert.ok(matches(e2,r2.status), `refund actor=${actor} expected ${e2} got ${r2.status}`);
    }
  });

  t.diagnostic(`rows=${rows}`);
  try {
    await pool.query('DELETE FROM payments WHERE gym_id = ANY($1::int[])', [[gA.rows[0].gym_id,gB.rows[0].gym_id]]);
    await pool.query('DELETE FROM memberships WHERE gym_id = ANY($1::int[])', [[gA.rows[0].gym_id,gB.rows[0].gym_id]]);
    await pool.query('DELETE FROM membership_plans WHERE gym_id = ANY($1::int[])', [[gA.rows[0].gym_id,gB.rows[0].gym_id]]);
    await pool.query('DELETE FROM members WHERE gym_id = ANY($1::int[])', [[gA.rows[0].gym_id,gB.rows[0].gym_id]]);
    await pool.query('DELETE FROM users WHERE user_id = ANY($1::int[])', [[ownerA.id,recepA.id,trainA.id,ownerB.id]]);
    await pool.query('DELETE FROM gyms WHERE gym_id = ANY($1::int[])', [[gA.rows[0].gym_id,gB.rows[0].gym_id]]);
  } catch {}
  server.close(); await pool.end();
});
