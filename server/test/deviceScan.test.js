import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { config } from 'dotenv';

config({ path: new URL('../.env', import.meta.url) });
const hasDb = Boolean(process.env.DATABASE_URL);

async function makeServer() {
  const { default: app } = await import('../src/app.js');
  const server = app.listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  const port = server.address().port;
  return { server, baseUrl: `http://127.0.0.1:${port}` };
}

function sha256Hex(value) {
  return crypto.createHash('sha256').update(value).digest('hex');
}

test('device scan multi-tenant and idempotency', { skip: !hasDb }, async (t) => {
  const { pool } = await import('../src/db/pool.js');
  const { server, baseUrl } = await makeServer();
  const suffix = crypto.randomBytes(4).toString('hex');

  let gym1, gym2, member2, device1, deviceInactive;
  const secret1 = crypto.randomBytes(32).toString('hex');
  const secretInactive = crypto.randomBytes(32).toString('hex');

  try {
    // Create gyms
    const g1 = await pool.query(
      `INSERT INTO gyms (name, slug) VALUES ($1, $2) RETURNING gym_id`,
      [`Test Gym 1 ${suffix}`, `test-gym-1-${suffix}`]
    );
    const g2 = await pool.query(
      `INSERT INTO gyms (name, slug) VALUES ($1, $2) RETURNING gym_id`,
      [`Test Gym 2 ${suffix}`, `test-gym-2-${suffix}`]
    );
    gym1 = g1.rows[0].gym_id;
    gym2 = g2.rows[0].gym_id;

    // Create member in gym2 with RFID
    const m2 = await pool.query(
      `INSERT INTO members (gym_id, full_name, email, rfid_card_uid, is_active)
       VALUES ($1, $2, $3, $4, true) RETURNING member_id`,
      [gym2, 'Gym2 Member', `gym2-${suffix}@test.local`, `RFID-G2-${suffix}`]
    );
    member2 = m2.rows[0].member_id;

    // Create active membership for gym2 member
    await pool.query(
      `INSERT INTO memberships (gym_id, member_id, plan_id, start_date, expiry_date)
       SELECT $1, $2, p.plan_id, CURRENT_DATE, CURRENT_DATE + 30
       FROM membership_plans p WHERE p.gym_id = $1 LIMIT 1`,
      [gym2, member2]
    ).catch(async () => {
      // fallback if no plan in gym2: create one
      await pool.query(
        `INSERT INTO membership_plans (gym_id, name, price, duration_days) VALUES ($1, 'Test Plan', 1000, 30) RETURNING plan_id`,
        [gym2]
      ).then(async (p) => {
        await pool.query(
          `INSERT INTO memberships (gym_id, member_id, plan_id, start_date, expiry_date)
           VALUES ($1, $2, $3, CURRENT_DATE, CURRENT_DATE + 30)`,
          [gym2, member2, p.rows[0].plan_id]
        );
      });
    });

    // Create devices
    const d1 = await pool.query(
      `INSERT INTO devices (gym_id, name, secret_hash, is_active) VALUES ($1, $2, $3, true) RETURNING device_id`,
      [gym1, `Scanner 1 ${suffix}`, sha256Hex(secret1)]
    );
    device1 = d1.rows[0].device_id;

    const di = await pool.query(
      `INSERT INTO devices (gym_id, name, secret_hash, is_active) VALUES ($1, $2, $3, false) RETURNING device_id`,
      [gym1, `Inactive ${suffix}`, sha256Hex(secretInactive)]
    );
    deviceInactive = di.rows[0].device_id;

    await t.test('gym-1 device cannot see or check in gym-2 member, even with gym-2 card UID', async () => {
      const eventId = crypto.randomUUID();
      const res = await fetch(`${baseUrl}/api/device/scan`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${secret1}` },
        body: JSON.stringify({ credential_type: 'rfid', credential: `RFID-G2-${suffix}`, event_id: eventId, scanned_at: new Date().toISOString() }),
      });
      assert.equal(res.status, 200);
      const body = await res.json();
      assert.equal(body.granted, false);
      assert.equal(body.code, 'UNKNOWN_CREDENTIAL');

      const att = await pool.query('SELECT COUNT(*)::int AS count FROM attendance WHERE member_id = $1', [member2]);
      assert.equal(att.rows[0].count, 0);
    });

    await t.test('duplicate event_id writes once', async () => {
      // create a gym1 member + membership
      const plan1 = await pool.query(
        `INSERT INTO membership_plans (gym_id, name, price, duration_days) VALUES ($1, 'Plan1', 1000, 30) RETURNING plan_id`,
        [gym1]
      );
      const m1 = await pool.query(
        `INSERT INTO members (gym_id, full_name, email, rfid_card_uid, is_active)
         VALUES ($1, $2, $3, $4, true) RETURNING member_id`,
        [gym1, 'Gym1 Member', `gym1-${suffix}@test.local`, `RFID-G1-${suffix}`]
      );
      await pool.query(
        `INSERT INTO memberships (gym_id, member_id, plan_id, start_date, expiry_date)
         VALUES ($1, $2, $3, CURRENT_DATE, CURRENT_DATE + 30)`,
        [gym1, m1.rows[0].member_id, plan1.rows[0].plan_id]
      );

      const eventId = crypto.randomUUID();
      const payload = { credential_type: 'rfid', credential: `RFID-G1-${suffix}`, event_id: eventId, scanned_at: new Date().toISOString() };
      const headers = { 'Content-Type': 'application/json', Authorization: `Bearer ${secret1}` };

      const r1 = await fetch(`${baseUrl}/api/device/scan`, { method: 'POST', headers, body: JSON.stringify(payload) });
      const b1 = await r1.json();
      const r2 = await fetch(`${baseUrl}/api/device/scan`, { method: 'POST', headers, body: JSON.stringify(payload) });
      const b2 = await r2.json();

      assert.equal(r1.status, 200);
      assert.equal(r2.status, 200);
      assert.equal(b1.granted, true);
      assert.equal(b1.code, 'CHECK_IN');
      assert.deepEqual(b2, b1);

      const att = await pool.query(`SELECT COUNT(*)::int AS count FROM attendance WHERE member_id = $1`, [m1.rows[0].member_id]);
      assert.equal(att.rows[0].count, 1);
    });

    await t.test('inactive device gets 401', async () => {
      const res = await fetch(`${baseUrl}/api/device/scan`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${secretInactive}` },
        body: JSON.stringify({ credential_type: 'rfid', credential: `RFID-G2-${suffix}`, event_id: crypto.randomUUID() }),
      });
      assert.equal(res.status, 401);
    });

  } finally {
    await new Promise((resolve) => server.close(resolve));
    // Cleanup best-effort
    try {
      if (gym1) {
        await pool.query('DELETE FROM device_scan_events WHERE gym_id = $1', [gym1]);
        await pool.query('DELETE FROM attendance WHERE gym_id = $1', [gym1]);
        await pool.query('DELETE FROM memberships WHERE gym_id = $1', [gym1]);
        await pool.query('DELETE FROM members WHERE gym_id = $1', [gym1]);
        await pool.query('DELETE FROM membership_plans WHERE gym_id = $1', [gym1]);
        await pool.query('DELETE FROM devices WHERE gym_id = $1', [gym1]);
        await pool.query('DELETE FROM gyms WHERE gym_id = $1', [gym1]);
      }
      if (gym2) {
        await pool.query('DELETE FROM device_scan_events WHERE gym_id = $1', [gym2]);
        await pool.query('DELETE FROM attendance WHERE gym_id = $1', [gym2]);
        await pool.query('DELETE FROM memberships WHERE gym_id = $1', [gym2]);
        await pool.query('DELETE FROM members WHERE gym_id = $1', [gym2]);
        await pool.query('DELETE FROM membership_plans WHERE gym_id = $1', [gym2]);
        await pool.query('DELETE FROM devices WHERE gym_id = $1', [gym2]);
        await pool.query('DELETE FROM gyms WHERE gym_id = $1', [gym2]);
      }
    } catch {}
    await pool.end();
  }
});