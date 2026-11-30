import { pool, withTransaction } from '../db/pool.js';
import HttpError from '../utils/httpError.js';
import { writeAuditLog } from '../utils/audit.js';

const ENROLLMENT_TTL = "60 seconds";

function isOnline(lastSeenAt) {
  if (!lastSeenAt) return false;
  const t = lastSeenAt instanceof Date ? lastSeenAt.getTime() : new Date(String(lastSeenAt)).getTime();
  return Date.now() - t <= 2 * 60 * 1000;
}

async function expireEnrollments(client = pool) {
  await client.query(
    `UPDATE device_enrollments
     SET status = 'expired', updated_at = CURRENT_TIMESTAMP
     WHERE status IN ('pending', 'captured', 'conflict') AND expires_at <= CURRENT_TIMESTAMP`
  );
}

async function getActiveEnrollmentForDevice(deviceId, client = pool) {
  await expireEnrollments(client);
  const { rows } = await client.query(
    `SELECT enrollment_id, gym_id, device_id, member_id, type, status, credential, slot_id, flags, conflict_member_id, created_by, created_at, expires_at
     FROM device_enrollments
     WHERE device_id = $1 AND status IN ('pending', 'captured', 'conflict') AND expires_at > CURRENT_TIMESTAMP
     ORDER BY enrollment_id DESC
     LIMIT 1`,
    [deviceId]
  );
  return rows[0] ?? null;
}

async function findMemberByRfid(uid, client = pool) {
  const { rows } = await client.query(
    `SELECT m.member_id, m.full_name, m.is_active, m.rfid_card_uid,
            act.plan_name, act.expiry_date::text AS expiry_date
     FROM members m
     LEFT JOIN LATERAL (
       SELECT p.name AS plan_name, ms.expiry_date
       FROM memberships ms
       JOIN membership_plans p ON p.plan_id = ms.plan_id
       WHERE ms.member_id = m.member_id AND ms.cancelled_at IS NULL
       ORDER BY ms.expiry_date DESC LIMIT 1
     ) act ON true
     WHERE m.rfid_card_uid = $1
     LIMIT 1`,
    [String(uid)]
  );
  return rows[0] ?? null;
}

function conflictPayload(member) {
  return {
    member_id: member.member_id,
    name: member.full_name,
    status: member.is_active ? 'active' : 'inactive',
    plan: member.plan_name ?? null,
    expiry_date: member.expiry_date ?? null,
  };
}

async function audit(action, { actorId, enrollmentId, oldValue, newValue }, client = pool) {
  await writeAuditLog({
    userId: actorId ?? null,
    tableName: 'device_enrollments',
    recordPk: enrollmentId,
    action,
    oldValue,
    newValue,
  }, client);
}

export async function listDevicesForEnrollment() {
  await expireEnrollments();
  const { rows } = await pool.query(
    `SELECT d.device_id, d.name, d.is_active, d.last_seen_at,
            (d.last_seen_at IS NOT NULL AND d.last_seen_at >= NOW() - INTERVAL '2 minutes') AS online,
            e.enrollment_id AS active_enrollment_id, e.type AS active_enrollment_type, e.expires_at AS active_enrollment_expires_at
     FROM devices d
     LEFT JOIN LATERAL (
       SELECT enrollment_id, type, expires_at
       FROM device_enrollments de
       WHERE de.device_id = d.device_id
         AND de.status IN ('pending', 'captured', 'conflict')
         AND de.expires_at > CURRENT_TIMESTAMP
       ORDER BY de.enrollment_id DESC
       LIMIT 1
     ) e ON true
     WHERE d.is_active = true
     ORDER BY d.name ASC, d.device_id ASC`
  );
  return rows.map((d) => ({
    device_id: d.device_id,
    name: d.name,
    is_active: d.is_active,
    last_seen_at: d.last_seen_at,
    online: Boolean(d.online),
    active_enrollment: d.active_enrollment_id ? {
      enrollment_id: d.active_enrollment_id,
      type: d.active_enrollment_type,
      expires_at: d.active_enrollment_expires_at,
    } : null,
  }));
}

export async function createEnrollment({ deviceId, type, memberId }, actorId) {
  return withTransaction(async (client) => {
    await expireEnrollments(client);

    const devRes = await client.query(
      `SELECT device_id, name, is_active, last_seen_at,
              (last_seen_at IS NOT NULL AND last_seen_at >= NOW() - INTERVAL '2 minutes') AS online
       FROM devices WHERE device_id = $1 FOR UPDATE`,
      [deviceId]
    );
    if (devRes.rows.length === 0) throw new HttpError(404, 'Device not found');
    const device = devRes.rows[0];
    if (!device.is_active) throw new HttpError(409, 'Device is inactive');
    if (!device.online) throw new HttpError(409, 'Device is offline');

    const active = await client.query(
      `SELECT enrollment_id FROM device_enrollments
       WHERE device_id = $1 AND status IN ('pending', 'captured', 'conflict') AND expires_at > CURRENT_TIMESTAMP
       LIMIT 1`,
      [deviceId]
    );
    if (active.rows.length > 0) throw new HttpError(409, 'Device already has an active enrollment session');

    if (memberId) {
      const m = await client.query('SELECT member_id FROM members WHERE member_id = $1', [memberId]);
      if (m.rows.length === 0) throw new HttpError(404, 'Member not found');
    }

    let slotId = null;
    if (type === 'fingerprint') {
      // Pick member's existing slot on this device when replacing, else first free slot.
      if (memberId) {
        const existing = await client.query(
          `SELECT slot_id FROM member_fingerprints WHERE device_id = $1 AND member_id = $2 ORDER BY slot_id ASC LIMIT 1`,
          [deviceId, memberId]
        );
        if (existing.rows[0]) slotId = existing.rows[0].slot_id;
      }
      if (slotId == null) {
        // Find first free slot (small range scan; devices typically have limited slots).
        const used = await client.query(
          `SELECT slot_id FROM member_fingerprints WHERE device_id = $1 ORDER BY slot_id ASC`,
          [deviceId]
        );
        const usedSet = new Set(used.rows.map((r) => Number(r.slot_id)));
        for (let i = 1; i <= 1000; i++) { // reasonable upper bound; can be increased
          if (!usedSet.has(i)) { slotId = i; break; }
        }
        if (slotId == null) throw new HttpError(409, 'No free fingerprint slots on this device');
      }
    }

    const { rows } = await client.query(
      `INSERT INTO device_enrollments (device_id, member_id, type, status, slot_id, created_by, expires_at)
       VALUES ($1, $2, $3, 'pending', $4, $5, CURRENT_TIMESTAMP + INTERVAL '${ENROLLMENT_TTL}')
       RETURNING enrollment_id, gym_id, device_id, member_id, type, status, credential, slot_id, flags, conflict_member_id, created_by, created_at, expires_at`,
      [deviceId, memberId ?? null, type, slotId, actorId ?? null]
    );

    await audit('create', { actorId, enrollmentId: rows[0].enrollment_id, newValue: { device_id: deviceId, type, member_id: memberId ?? null } }, client);
    return rows[0];
  });
}

export async function getEnrollment(enrollmentId) {
  await expireEnrollments();
  const { rows } = await pool.query(
    `SELECT e.enrollment_id, e.gym_id, e.device_id, e.member_id, e.type, e.status, e.credential, e.slot_id, e.flags, e.conflict_member_id,
            e.created_by, e.created_at, e.expires_at,
            cm.full_name AS conflict_name, cm.is_active AS conflict_is_active, cm.rfid_card_uid AS conflict_rfid
     FROM device_enrollments e
     LEFT JOIN members cm ON cm.member_id = e.conflict_member_id
     WHERE e.enrollment_id = $1`,
    [enrollmentId]
  );
  const e = rows[0];
  if (!e) return null;

  let conflictMember = null;
  let allowedActions = [];
  if (e.status === 'conflict' && e.conflict_member_id) {
    const cm = await pool.query(
      `SELECT m.member_id, m.full_name, m.is_active, m.rfid_card_uid,
              act.plan_name, act.expiry_date::text AS expiry_date
       FROM members m
       LEFT JOIN LATERAL (
         SELECT p.name AS plan_name, ms.expiry_date
         FROM memberships ms
         JOIN membership_plans p ON p.plan_id = ms.plan_id
         WHERE ms.member_id = m.member_id AND ms.cancelled_at IS NULL
         ORDER BY ms.expiry_date DESC LIMIT 1
       ) act ON true
       WHERE m.member_id = $1`,
      [e.conflict_member_id]
    );
    if (cm.rows[0]) {
      conflictMember = conflictPayload(cm.rows[0]);
      allowedActions = ['cancel', 'transfer'];
      // Swap only when both members exist, are saved, and each already has an RFID.
      // We can only know the target member's RFID if member_id is set.
      if (e.member_id) {
        const target = await pool.query('SELECT member_id, rfid_card_uid FROM members WHERE member_id = $1', [e.member_id]);
        const targetHasRfid = Boolean(target.rows[0]?.rfid_card_uid);
        const conflictHasRfid = Boolean(cm.rows[0].rfid_card_uid);
        if (targetHasRfid && conflictHasRfid) allowedActions.push('swap');
      }
    }
  }

  return {
    enrollment_id: e.enrollment_id,
    device_id: e.device_id,
    member_id: e.member_id,
    type: e.type,
    status: e.status,
    credential: e.credential,
    slot_id: e.slot_id,
    flags: e.flags ?? {},
    conflict_member: conflictMember,
    allowed_actions: allowedActions,
    created_at: e.created_at,
    expires_at: e.expires_at,
  };
}

export async function cancelEnrollment(enrollmentId, actorId) {
  return withTransaction(async (client) => {
    await expireEnrollments(client);
    const { rows } = await client.query(
      `SELECT enrollment_id, device_id, type, status, slot_id, member_id, flags
       FROM device_enrollments WHERE enrollment_id = $1 FOR UPDATE`,
      [enrollmentId]
    );
    const e = rows[0];
    if (!e) throw new HttpError(404, 'Enrollment not found');
    if (!['pending', 'captured', 'conflict'].includes(e.status)) {
      throw new HttpError(409, 'Enrollment cannot be cancelled in its current state');
    }

    await client.query(
      `UPDATE device_enrollments SET status = 'cancelled', updated_at = CURRENT_TIMESTAMP WHERE enrollment_id = $1`,
      [enrollmentId]
    );

    // If receptionist abandons form after sensor stored a template, free that slot.
    if (e.type === 'fingerprint' && e.status === 'captured' && e.slot_id != null) {
      await client.query(
        `INSERT INTO device_commands (device_id, type, payload, status)
         VALUES ($1, 'DELETE_SLOT', $2, 'pending')`,
        [e.device_id, JSON.stringify({ slot_id: e.slot_id, enrollment_id: enrollmentId })]
      );
    }

    await audit('cancel', { actorId, enrollmentId, oldValue: { status: e.status }, newValue: { status: 'cancelled' } }, client);
    return { enrollment_id: enrollmentId, status: 'cancelled' };
  });
}

export async function getDevicePoll(deviceId) {
  await expireEnrollments();
  const active = await getActiveEnrollmentForDevice(deviceId);
  const cmds = await pool.query(
    `UPDATE device_commands
     SET status = 'ack', acked_at = CURRENT_TIMESTAMP
     WHERE command_id IN (
       SELECT command_id FROM device_commands
       WHERE device_id = $1 AND status = 'pending'
       ORDER BY command_id ASC
       LIMIT 20
     )
     RETURNING command_id, type, payload`,
    [deviceId]
  );

  const commands = cmds.rows.map((c) => ({ command_id: c.command_id, type: c.type, ...(c.payload ?? {}) }));

  if (!active) return { mode: 'attendance', commands };

  if (active.type === 'rfid') {
    return { mode: 'enroll_rfid', session_id: active.enrollment_id, expires_at: active.expires_at, commands };
  }
  return {
    mode: 'enroll_fingerprint',
    session_id: active.enrollment_id,
    slot_id: active.slot_id,
    expires_at: active.expires_at,
    commands,
  };
}

export async function captureRfidScan({ deviceId, uid }) {
  return withTransaction(async (client) => {
    await expireEnrollments(client);
    const active = await client.query(
      `SELECT enrollment_id, gym_id, device_id, member_id, type, status
       FROM device_enrollments
       WHERE device_id = $1 AND type = 'rfid' AND status = 'pending' AND expires_at > CURRENT_TIMESTAMP
       ORDER BY enrollment_id DESC
       LIMIT 1
       FOR UPDATE`,
      [deviceId]
    );
    const e = active.rows[0];
    if (!e) return null;

    const uidStr = String(uid).trim();
    const existing = await findMemberByRfid(uidStr, client);

    if (existing && e.member_id && Number(existing.member_id) === Number(e.member_id)) {
      await client.query(
        `UPDATE device_enrollments
         SET status = 'captured', credential = $2, flags = jsonb_set(COALESCE(flags,'{}'::jsonb), '{same_member}', 'true'::jsonb), updated_at = CURRENT_TIMESTAMP
         WHERE enrollment_id = $1`,
        [e.enrollment_id, uidStr]
      );
      await audit('capture_same_member', { actorId: null, enrollmentId: e.enrollment_id, newValue: { credential: uidStr } }, client);
      return { enrollment_id: e.enrollment_id, status: 'captured', same_member: true };
    }

    if (existing) {
      await client.query(
        `UPDATE device_enrollments
         SET status = 'conflict', credential = $2, conflict_member_id = $3, updated_at = CURRENT_TIMESTAMP
         WHERE enrollment_id = $1`,
        [e.enrollment_id, uidStr, existing.member_id]
      );
      await audit('capture_conflict', { actorId: null, enrollmentId: e.enrollment_id, newValue: { credential: uidStr, conflict_member_id: existing.member_id } }, client);
      return { enrollment_id: e.enrollment_id, status: 'conflict', conflict_member_id: existing.member_id };
    }

    await client.query(
      `UPDATE device_enrollments
       SET status = 'captured', credential = $2, conflict_member_id = NULL, updated_at = CURRENT_TIMESTAMP
       WHERE enrollment_id = $1`,
      [e.enrollment_id, uidStr]
    );
    await audit('capture', { actorId: null, enrollmentId: e.enrollment_id, newValue: { credential: uidStr } }, client);
    return { enrollment_id: e.enrollment_id, status: 'captured' };
  });
}

export async function recordFingerprintResult({ deviceId, sessionId, status, slotId, matchedSlotId }) {
  return withTransaction(async (client) => {
    await expireEnrollments(client);
    const { rows } = await client.query(
      `SELECT enrollment_id, device_id, member_id, type, status, slot_id
       FROM device_enrollments
       WHERE enrollment_id = $1 AND device_id = $2
       FOR UPDATE`,
      [sessionId, deviceId]
    );
    const e = rows[0];
    if (!e) throw new HttpError(404, 'Enrollment session not found');
    if (e.type !== 'fingerprint') throw new HttpError(422, 'Enrollment session is not for fingerprint');

    if (!['pending', 'captured', 'conflict'].includes(e.status)) {
      return { ok: true, ignored: true, status: e.status };
    }

    if (status === 'failed') {
      await client.query(
        `UPDATE device_enrollments SET status = 'failed', updated_at = CURRENT_TIMESTAMP WHERE enrollment_id = $1`,
        [e.enrollment_id]
      );
      await audit('fingerprint_failed', { actorId: null, enrollmentId: e.enrollment_id, newValue: { status: 'failed' } }, client);
      return { ok: true, status: 'failed' };
    }

    const finalSlot = Number.isInteger(Number(slotId)) ? Number(slotId) : e.slot_id;
    const flags = {};
    let conflictMemberId = null;
    let nextStatus = 'captured';

    if (matchedSlotId !== undefined && matchedSlotId !== null && String(matchedSlotId) !== '') {
      const matched = await client.query(
        `SELECT mf.member_id, m.full_name
         FROM member_fingerprints mf
         JOIN members m ON m.member_id = mf.member_id
         WHERE mf.device_id = $1 AND mf.slot_id = $2
         LIMIT 1`,
        [deviceId, Number(matchedSlotId)]
      );
      const matchedMember = matched.rows[0];
      if (matchedMember && (!e.member_id || Number(matchedMember.member_id) !== Number(e.member_id))) {
        flags.fingerprint_match = {
          matched_slot_id: Number(matchedSlotId),
          matched_member_id: matchedMember.member_id,
          matched_member_name: matchedMember.full_name,
        };
        conflictMemberId = matchedMember.member_id;
        nextStatus = 'conflict';
      }
      // Same member's own slot: no flag
    }

    await client.query(
      `UPDATE device_enrollments
       SET status = $2, slot_id = $3, flags = COALESCE(flags,'{}'::jsonb) || $4::jsonb, conflict_member_id = $5, credential = $6, updated_at = CURRENT_TIMESTAMP
       WHERE enrollment_id = $1`,
      [e.enrollment_id, nextStatus, finalSlot, JSON.stringify(flags), conflictMemberId, finalSlot != null ? String(finalSlot) : null]
    );
    await audit(nextStatus === 'conflict' ? 'fingerprint_conflict' : 'fingerprint_captured', {
      actorId: null, enrollmentId: e.enrollment_id, newValue: { status: nextStatus, slot_id: finalSlot, flags }
    }, client);

    return { ok: true, status: nextStatus, slot_id: finalSlot, flags };
  });
}
