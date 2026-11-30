import { pool, withTransaction } from '../db/pool.js';
import { findPendingSessionForDevice, markScanSessionCaptured, markScanSessionConflict } from './scanSessions.service.js';
import { captureRfidScan, getDevicePoll } from './enrollments.service.js';

const DENY = (code, name, message, detail = '') => ({ granted: false, code, name: name ?? '', days_left: null, message, detail });

async function findExistingEvent(eventId) {
  const { rows } = await pool.query(
    'SELECT response FROM device_scan_events WHERE event_id = $1',
    [eventId]
  );
  return rows[0]?.response ?? null;
}

async function storeEvent({ eventId, deviceId, response }) {
  await pool.query(
    `INSERT INTO device_scan_events (event_id, device_id, response)
     VALUES ($1, $2, $3)
     ON CONFLICT (gym_id, event_id) DO NOTHING`,
    [eventId, deviceId, JSON.stringify(response)]
  );
}

async function resolveMember({ credentialType, credential, deviceId }) {
  if (credentialType === 'rfid') {
    const { rows } = await pool.query(
      `SELECT m.member_id, m.full_name, m.is_active
       FROM members m
       WHERE m.rfid_card_uid = $1`,
      [String(credential)]
    );
    return rows[0] ?? null;
  }

  const slotId = Number.parseInt(String(credential), 10);
  if (!Number.isInteger(slotId)) return null;
  const { rows } = await pool.query(
    `SELECT m.member_id, m.full_name, m.is_active
     FROM member_fingerprints mf
     JOIN members m ON m.member_id = mf.member_id
     WHERE mf.device_id = $1 AND mf.slot_id = $2`,
    [deviceId, slotId]
  );
  return rows[0] ?? null;
}

async function getMembershipState(memberId) {
  const { rows } = await pool.query(
    `SELECT
       ms.membership_id,
       ms.expiry_date::text AS expiry_date,
       ms.is_paused,
       ms.cancelled_at IS NOT NULL AS is_cancelled,
       (ms.expiry_date - CURRENT_DATE)::int AS days_left,
       CASE
         WHEN ms.cancelled_at IS NOT NULL THEN 'cancelled'
         WHEN ms.is_paused THEN 'paused'
         WHEN ms.expiry_date >= CURRENT_DATE THEN 'active'
         ELSE 'expired'
       END AS status
     FROM memberships ms
     WHERE ms.member_id = $1
     ORDER BY
       CASE
         WHEN ms.cancelled_at IS NULL AND ms.is_paused = false AND ms.expiry_date >= CURRENT_DATE THEN 0
         WHEN ms.is_paused = true AND ms.cancelled_at IS NULL THEN 1
         WHEN ms.cancelled_at IS NULL AND ms.expiry_date < CURRENT_DATE THEN 2
         ELSE 3
       END,
       ms.expiry_date DESC,
       ms.membership_id DESC
     LIMIT 1`,
    [memberId]
  );
  return rows[0] ?? null;
}

async function findRecentDuplicate(memberId) {
  const { rows } = await pool.query(
    `SELECT attendance_id
     FROM attendance
     WHERE member_id = $1
       AND (date + COALESCE(check_out, check_in)) >= (CURRENT_TIMESTAMP - INTERVAL '30 seconds')
     ORDER BY attendance_id DESC
     LIMIT 1`,
    [memberId]
  );
  return rows.length > 0;
}

async function findOpenAttendance(memberId) {
  const { rows } = await pool.query(
    `SELECT attendance_id
     FROM attendance
     WHERE member_id = $1 AND check_out IS NULL
     ORDER BY attendance_id DESC
     LIMIT 1`,
    [memberId]
  );
  return rows[0] ?? null;
}

async function isCredentialRegistered({ credentialType, credential, deviceId }) {
  if (credentialType === 'rfid') {
    const { rows } = await pool.query(
      `SELECT member_id, full_name FROM members WHERE rfid_card_uid = $1 LIMIT 1`,
      [String(credential)]
    );
    return rows[0] ? { type: 'member', ...rows[0] } : null;
  }
  const slotId = Number.parseInt(String(credential), 10);
  if (!Number.isInteger(slotId)) return { type: 'invalid', reason: 'Invalid fingerprint slot' };
  const { rows } = await pool.query(
    `SELECT mf.member_id, m.full_name
     FROM member_fingerprints mf
     JOIN members m ON m.member_id = mf.member_id
     WHERE mf.device_id = $1 AND mf.slot_id = $2
     LIMIT 1`,
    [deviceId, slotId]
  );
  return rows[0] ? { type: 'member', ...rows[0] } : null;
}

export async function scanDevice({ deviceId, credentialType, credential, eventId }) {
  const existing = await findExistingEvent(eventId);
  if (existing) return existing;

  // New enrollment mode (device_enrollments): blocks normal attendance while active.
  const activeEnrollment = await pool.query(
    `SELECT enrollment_id, type, status
     FROM device_enrollments
     WHERE device_id = $1 AND status IN ('pending', 'captured', 'conflict') AND expires_at > CURRENT_TIMESTAMP
     ORDER BY enrollment_id DESC
     LIMIT 1`,
    [deviceId]
  );
  const enrollment = activeEnrollment.rows[0];
  if (enrollment) {
    if (enrollment.type === 'rfid' && credentialType === 'rfid') {
      await captureRfidScan({ deviceId, uid: credential });
      const res = { granted: false, code: 'ENROLLMENT_CAPTURED', message: 'CARD READ', name: '', days_left: null, detail: 'Enrollment mode' };
      await storeEvent({ eventId, deviceId, response: res });
      return (await findExistingEvent(eventId)) ?? res;
    }
    // Fingerprint enrollment or mismatched scan type during enrollment: do not take attendance.
    const res = { granted: false, code: 'ENROLLMENT_CAPTURED', message: 'ENROLLMENT MODE', name: '', days_left: null, detail: 'Device is in enrollment mode' };
    await storeEvent({ eventId, deviceId, response: res });
    return (await findExistingEvent(eventId)) ?? res;
  }

  const pendingSession = await findPendingSessionForDevice(deviceId, credentialType);
  if (pendingSession) {
    const registered = await isCredentialRegistered({ credentialType, credential, deviceId });
    if (registered?.type === 'invalid') {
      const res = { granted: false, code: 'UNKNOWN_CREDENTIAL', name: '', days_left: null, message: 'INVALID CREDENTIAL', detail: registered.reason };
      await storeEvent({ eventId, deviceId, response: res });
      return (await findExistingEvent(eventId)) ?? res;
    }
    if (registered) {
      await markScanSessionConflict(pendingSession.scan_session_id, credential, `Already registered to ${registered.full_name}`);
      const res = { granted: false, code: 'DUPLICATE', name: registered.full_name, days_left: null, message: 'ALREADY REGISTERED', detail: `Assigned to ${registered.full_name}` };
      await storeEvent({ eventId, deviceId, response: res });
      return (await findExistingEvent(eventId)) ?? res;
    }

    await markScanSessionCaptured(pendingSession.scan_session_id, credential);
    const res = { granted: false, code: 'DUPLICATE', name: 'Enrollment', days_left: null, message: 'CREDENTIAL CAPTURED', detail: 'Assign in dashboard' };
    await storeEvent({ eventId, deviceId, response: res });
    return (await findExistingEvent(eventId)) ?? res;
  }

  const member = await resolveMember({ credentialType, credential, deviceId });
  if (!member) {
    const res = DENY(
      'UNKNOWN_CREDENTIAL',
      '',
      credentialType === 'rfid' ? 'UNKNOWN CARD' : 'FINGERPRINT NOT RECOGNISED',
      'Please see the front desk'
    );
    await storeEvent({ eventId, deviceId, response: res });
    return (await findExistingEvent(eventId)) ?? res;
  }

  if (!member.is_active) {
    const res = DENY('MEMBER_INACTIVE', member.full_name, 'Account inactive', 'Please see the front desk');
    await storeEvent({ eventId, deviceId, response: res });
    return (await findExistingEvent(eventId)) ?? res;
  }

  const membership = await getMembershipState(member.member_id);
  if (!membership) {
    const res = DENY('MEMBERSHIP_EXPIRED', member.full_name, 'No active membership', 'Please see the front desk');
    await storeEvent({ eventId, deviceId, response: res });
    return (await findExistingEvent(eventId)) ?? res;
  }

  if (membership.status === 'cancelled') {
    const res = DENY('MEMBERSHIP_CANCELLED', member.full_name, 'Membership cancelled', 'Please see the front desk');
    await storeEvent({ eventId, deviceId, response: res });
    return (await findExistingEvent(eventId)) ?? res;
  }
  if (membership.status === 'paused') {
    const res = DENY('MEMBERSHIP_PAUSED', member.full_name, 'Membership paused', 'Please see the front desk');
    await storeEvent({ eventId, deviceId, response: res });
    return (await findExistingEvent(eventId)) ?? res;
  }
  if (membership.status === 'expired') {
    const daysAgo = Math.abs(Number(membership.days_left ?? 0));
    const res = DENY('MEMBERSHIP_EXPIRED', member.full_name, daysAgo > 0 ? `Expired ${daysAgo} days ago` : 'Membership expired', 'Please renew');
    await storeEvent({ eventId, deviceId, response: res });
    return (await findExistingEvent(eventId)) ?? res;
  }

  const daysLeft = Math.max(0, Number(membership.days_left ?? 0));

  const result = await withTransaction(async (client) => {
    // Idempotency race guard inside transaction
    const existingEvent = await client.query('SELECT response FROM device_scan_events WHERE event_id = $1', [eventId]);
    if (existingEvent.rows[0]?.response) return existingEvent.rows[0].response;

    const dup = await client.query(
      `SELECT attendance_id
       FROM attendance
       WHERE member_id = $1
         AND (date + COALESCE(check_out, check_in)) >= (CURRENT_TIMESTAMP - INTERVAL '30 seconds')
       ORDER BY attendance_id DESC
       LIMIT 1`,
      [member.member_id]
    );
    if (dup.rows.length > 0) {
      const res = { granted: false, code: 'DUPLICATE', name: member.full_name, days_left: daysLeft, message: 'ALREADY SCANNED', detail: 'Please wait' };
      await client.query(
        `INSERT INTO device_scan_events (event_id, device_id, response)
         VALUES ($1, $2, $3)
         ON CONFLICT (gym_id, event_id) DO NOTHING`,
        [eventId, deviceId, JSON.stringify(res)]
      );
      const stored = await client.query('SELECT response FROM device_scan_events WHERE event_id = $1', [eventId]);
      return stored.rows[0]?.response ?? res;
    }

    // Auto-close stale open rows from previous days as missed checkout.
    await client.query(
      `UPDATE attendance
       SET check_out = TIME '23:59:59'
       WHERE member_id = $1 AND check_out IS NULL AND date < CURRENT_DATE`,
      [member.member_id]
    );

    const open = await client.query(
      `SELECT attendance_id
       FROM attendance
       WHERE member_id = $1 AND date = CURRENT_DATE AND check_out IS NULL
       ORDER BY attendance_id DESC
       LIMIT 1`,
      [member.member_id]
    );

    let res;
    if (open.rows.length > 0) {
      await client.query(
        `UPDATE attendance SET check_out = CURRENT_TIMESTAMP::time, event_id = COALESCE(event_id, $2)
         WHERE attendance_id = $1`,
        [open.rows[0].attendance_id, eventId]
      );
      res = { granted: true, code: 'CHECK_OUT', name: member.full_name, days_left: daysLeft, message: 'GOODBYE', detail: 'See you soon' };
    } else {
      await client.query(
        `INSERT INTO attendance (member_id, date, check_in, source, event_id)
         VALUES ($1, CURRENT_DATE, CURRENT_TIMESTAMP::time, $2, $3)`,
        [member.member_id, credentialType === 'fingerprint' ? 'fingerprint' : 'rfid', eventId]
      );
      res = {
        granted: true,
        code: 'CHECK_IN',
        name: member.full_name,
        days_left: daysLeft,
        message: 'WELCOME',
        detail: daysLeft <= 7 ? `${daysLeft} days left - renew soon` : `${daysLeft} days left`,
      };
    }

    await client.query(
      `INSERT INTO device_scan_events (event_id, device_id, response)
       VALUES ($1, $2, $3)
       ON CONFLICT (gym_id, event_id) DO NOTHING`,
      [eventId, deviceId, JSON.stringify(res)]
    );
    const stored = await client.query('SELECT response FROM device_scan_events WHERE event_id = $1', [eventId]);
    return stored.rows[0]?.response ?? res;
  });

  return result;
}