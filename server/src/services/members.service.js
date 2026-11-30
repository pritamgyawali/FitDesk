import { pool, withTransaction } from '../db/pool.js';
import { writeAuditLog } from '../utils/audit.js';
import HttpError from '../utils/httpError.js';

const BASE_SELECT = `
  SELECT m.member_id, m.full_name, m.email, m.phone, m.gender, m.dob, m.join_date,
         m.emergency_contact, m.is_active, m.rfid_card_uid,
         act.plan_id AS active_plan_id, p.name AS active_plan_name,
         act.expiry_date AS active_until, act.is_paused AS active_paused
  FROM members m
  LEFT JOIN LATERAL (
    SELECT ms.expiry_date, ms.is_paused, ms.plan_id
    FROM memberships ms
    WHERE ms.member_id = m.member_id AND ms.expiry_date >= CURRENT_DATE
    ORDER BY ms.expiry_date DESC LIMIT 1
  ) act ON true
  LEFT JOIN membership_plans p ON p.plan_id = act.plan_id`;

export async function listMembers({ search, status, page = 1, limit = 20 }) {
  const conditions = ['1=1'];
  const params = [];

  if (search) {
    params.push(`%${search.trim()}%`);
    conditions.push(
      `(m.full_name ILIKE $${params.length} OR m.email ILIKE $${params.length} OR m.phone ILIKE $${params.length} OR m.rfid_card_uid ILIKE $${params.length})`
    );
  }
  if (status === 'active') {
    conditions.push('m.is_active = true');
  } else if (status === 'inactive') {
    conditions.push('m.is_active = false');
  }

  const where = conditions.join(' AND ');

  const dataParams = [...params, limit, (page - 1) * limit];
  const dataRes = await pool.query(
    `${BASE_SELECT} WHERE ${where} ORDER BY m.member_id DESC LIMIT $${dataParams.length - 1} OFFSET $${dataParams.length}`,
    dataParams
  );

  const countRes = await pool.query(
    `SELECT COUNT(*)::int AS total FROM members m WHERE ${where}`,
    params
  );

  return { members: dataRes.rows, total: countRes.rows[0].total, page, limit };
}

export async function getMember(memberId) {
  const { rows } = await pool.query(`${BASE_SELECT} WHERE m.member_id = $1`, [memberId]);
  return rows[0] ?? null;
}

export async function getMemberByCard(cardUid) {
  const { rows } = await pool.query(`${BASE_SELECT} WHERE m.rfid_card_uid = $1`, [cardUid]);
  return rows[0] ?? null;
}

async function findRfidConflict(client, uid, excludeMemberId = null) {
  const params = [String(uid)];
  let sql = `SELECT member_id, full_name, is_active, rfid_card_uid FROM members WHERE rfid_card_uid = $1`;
  if (excludeMemberId != null) { params.push(excludeMemberId); sql += ` AND member_id <> $2`; }
  sql += ' LIMIT 1';
  const { rows } = await client.query(sql, params);
  return rows[0] ?? null;
}

async function lockMembersInOrder(client, ids) {
  const sorted = [...new Set(ids.filter((id) => id != null))].sort((a, b) => a - b);
  for (const id of sorted) {
    await client.query('SELECT member_id FROM members WHERE member_id = $1 FOR UPDATE', [id]);
  }
  return sorted;
}

async function applyRfidForMember(client, { targetMemberId, rfid, actorId, isNewMember }) {
  if (!rfid) return;
  const uid = String(rfid.uid ?? '').trim();
  if (!uid) throw new HttpError(422, 'RFID uid is required');

  const conflict = await findRfidConflict(client, uid, targetMemberId);
  if (!conflict) {
    await client.query('UPDATE members SET rfid_card_uid = $1 WHERE member_id = $2', [uid, targetMemberId]);
    return;
  }

  if (Number(conflict.member_id) === Number(targetMemberId)) return; // already assigned to this member

  const onConflict = rfid.on_conflict;
  if (onConflict !== 'transfer' && onConflict !== 'swap') {
    const err = new HttpError(409, 'RFID UID already assigned to another member');
    err.conflictMember = { member_id: conflict.member_id, name: conflict.full_name, is_active: conflict.is_active };
    throw err;
  }

  if (onConflict === 'swap') {
    if (isNewMember) throw new HttpError(422, 'Swap is not available for new members');
    const target = await client.query('SELECT member_id, rfid_card_uid FROM members WHERE member_id = $1', [targetMemberId]);
    const targetUid = target.rows[0]?.rfid_card_uid;
    if (!targetUid) throw new HttpError(422, 'Swap requires the target member to already have an RFID card');
    if (!conflict.rfid_card_uid) throw new HttpError(422, 'Swap requires the conflicting member to already have an RFID card');

    await lockMembersInOrder(client, [targetMemberId, conflict.member_id]);
    // Set one side to NULL first to satisfy unique index checked per statement.
    await client.query('UPDATE members SET rfid_card_uid = NULL WHERE member_id = $1', [conflict.member_id]);
    await client.query('UPDATE members SET rfid_card_uid = $1 WHERE member_id = $2', [uid, targetMemberId]);
    await client.query('UPDATE members SET rfid_card_uid = $1 WHERE member_id = $2', [targetUid, conflict.member_id]);
    await writeAuditLog({ userId: actorId, tableName: 'members', recordPk: targetMemberId, action: 'rfid_swap', newValue: { from_member_id: conflict.member_id, received_uid: uid, gave_uid: targetUid } }, client);
    await writeAuditLog({ userId: actorId, tableName: 'members', recordPk: conflict.member_id, action: 'rfid_swap', newValue: { from_member_id: targetMemberId, received_uid: targetUid, gave_uid: uid } }, client);
    return;
  }

  // transfer/move
  await lockMembersInOrder(client, [targetMemberId, conflict.member_id]);
  await client.query('UPDATE members SET rfid_card_uid = NULL WHERE member_id = $1', [conflict.member_id]);
  await client.query('UPDATE members SET rfid_card_uid = $1 WHERE member_id = $2', [uid, targetMemberId]);
  await writeAuditLog({ userId: actorId, tableName: 'members', recordPk: conflict.member_id, action: 'rfid_transfer_away', newValue: { uid, to_member_id: targetMemberId } }, client);
  await writeAuditLog({ userId: actorId, tableName: 'members', recordPk: targetMemberId, action: 'rfid_transfer_in', newValue: { uid, from_member_id: conflict.member_id } }, client);
}

async function applyFingerprintForMember(client, { targetMemberId, fingerprint, actorId }) {
  if (!fingerprint) return;
  const deviceId = Number(fingerprint.device_id);
  const slotId = Number(fingerprint.slot_id);
  if (!Number.isInteger(deviceId) || !Number.isInteger(slotId)) throw new HttpError(422, 'Invalid fingerprint payload');

  const dev = await client.query('SELECT device_id FROM devices WHERE device_id = $1', [deviceId]);
  if (dev.rows.length === 0) throw new HttpError(404, 'Device not found');

  const existing = await client.query(
    `SELECT fingerprint_id, member_id FROM member_fingerprints WHERE device_id = $1 AND slot_id = $2 FOR UPDATE`,
    [deviceId, slotId]
  );
  const slot = existing.rows[0];

  if (slot && Number(slot.member_id) === Number(targetMemberId)) {
    // replace/reuse same member's slot - mapping already exists
    await writeAuditLog({ userId: actorId, tableName: 'member_fingerprints', recordPk: slot.fingerprint_id, action: 'replace', newValue: { member_id: targetMemberId, device_id: deviceId, slot_id: slotId } }, client);
    return;
  }

  if (slot && Number(slot.member_id) !== Number(targetMemberId)) {
    if (!fingerprint.confirmed_flag) {
      const other = await client.query('SELECT full_name FROM members WHERE member_id = $1', [slot.member_id]);
      const err = new HttpError(409, 'Fingerprint slot is already assigned to another member');
      err.conflictMember = { member_id: slot.member_id, name: other.rows[0]?.full_name ?? 'Unknown' };
      throw err;
    }
    await client.query('DELETE FROM member_fingerprints WHERE fingerprint_id = $1', [slot.fingerprint_id]);
    await writeAuditLog({ userId: actorId, tableName: 'member_fingerprints', recordPk: slot.fingerprint_id, action: 'flagged_continue_remove', oldValue: { member_id: slot.member_id, device_id: deviceId, slot_id: slotId }, newValue: { reassigned_to: targetMemberId } }, client);
  }

  const { rows } = await client.query(
    `INSERT INTO member_fingerprints (member_id, device_id, slot_id)
     VALUES ($1, $2, $3)
     RETURNING fingerprint_id, member_id, device_id, slot_id`,
    [targetMemberId, deviceId, slotId]
  );
  await writeAuditLog({ userId: actorId, tableName: 'member_fingerprints', recordPk: rows[0].fingerprint_id, action: fingerprint.confirmed_flag ? 'flagged_continue_assign' : 'assign', newValue: rows[0] }, client);
}

export async function createMember(data, actorId) {
  return withTransaction(async (client) => {
    const rfidUid = data.rfid?.uid ? String(data.rfid.uid).trim() : (data.rfidCardUid ?? null);

    // If no explicit conflict action, do a simple precheck for nicer 409
    if (rfidUid && !data.rfid?.on_conflict) {
      const conflict = await findRfidConflict(client, rfidUid, null);
      if (conflict) {
        const err = new HttpError(409, 'RFID UID already assigned to another member');
        err.conflictMember = { member_id: conflict.member_id, name: conflict.full_name, is_active: conflict.is_active };
        throw err;
      }
    }

    const { rows } = await client.query(
      `INSERT INTO members (full_name, email, phone, gender, dob, emergency_contact, rfid_card_uid)
       VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING member_id`,
      [
        data.fullName.trim(),
        data.email.toLowerCase().trim(),
        data.phone ?? null,
        data.gender ?? null,
        data.dob ?? null,
        data.emergencyContact ?? null,
        rfidUid && !data.rfid?.on_conflict ? rfidUid : null,
      ]
    );
    const memberId = rows[0].member_id;

    if (data.rfid?.uid) {
      await applyRfidForMember(client, { targetMemberId: memberId, rfid: data.rfid, actorId, isNewMember: true });
    }
    if (data.fingerprint) {
      await applyFingerprintForMember(client, { targetMemberId: memberId, fingerprint: data.fingerprint, actorId });
    }

    const member = (await client.query(`${BASE_SELECT} WHERE m.member_id = $1`, [memberId])).rows[0];
    await writeAuditLog({ userId: actorId, tableName: 'members', recordPk: memberId, action: 'create', newValue: { full_name: member.full_name, email: member.email } }, client);
    return member;
  }).catch((err) => {
    if (err?.code === '23505' && err?.constraint?.includes('rfid')) {
      throw new HttpError(409, 'RFID UID already assigned to another member');
    }
    throw err;
  });
}

export async function updateMember(memberId, data, actorId) {
  return withTransaction(async (client) => {
    const before = (await client.query(`${BASE_SELECT} WHERE m.member_id = $1`, [memberId])).rows[0];
    if (!before) return null;

    const fields = [];
    const params = [memberId];
    const map = {
      fullName: 'full_name',
      email: 'email',
      phone: 'phone',
      gender: 'gender',
      dob: 'dob',
      emergencyContact: 'emergency_contact',
      rfidCardUid: 'rfid_card_uid',
      isActive: 'is_active',
    };
    for (const [key, column] of Object.entries(map)) {
      if (data[key] !== undefined) {
        params.push(data[key]);
        fields.push(`${column} = $${params.length}`);
      }
    }

    // Simple direct rfidCardUid assignment: check conflict unless same member
    if (data.rfidCardUid !== undefined && data.rfidCardUid !== null && !data.rfid) {
      const conflict = await findRfidConflict(client, String(data.rfidCardUid), memberId);
      if (conflict) {
        const err = new HttpError(409, 'RFID UID already assigned to another member');
        err.conflictMember = { member_id: conflict.member_id, name: conflict.full_name, is_active: conflict.is_active };
        throw err;
      }
    }

    if (fields.length > 0) {
      await client.query(`UPDATE members SET ${fields.join(', ')} WHERE member_id = $1`, params);
    }

    if (data.rfid) {
      await applyRfidForMember(client, { targetMemberId: memberId, rfid: data.rfid, actorId, isNewMember: false });
    }
    if (data.fingerprint) {
      await applyFingerprintForMember(client, { targetMemberId: memberId, fingerprint: data.fingerprint, actorId });
    }

    const after = (await client.query(`${BASE_SELECT} WHERE m.member_id = $1`, [memberId])).rows[0];
    await writeAuditLog({ userId: actorId, tableName: 'members', recordPk: memberId, action: 'update', oldValue: before, newValue: after }, client);
    return after;
  }).catch((err) => {
    if (err?.code === '23505' && err?.constraint?.includes('rfid')) {
      throw new HttpError(409, 'RFID UID already assigned to another member');
    }
    throw err;
  });
}

export async function archiveMember(memberId, actorId) {
  const { rowCount } = await pool.query(
    'UPDATE members SET is_active = false WHERE member_id = $1 AND is_active = true',
    [memberId]
  );
  if (rowCount > 0) {
    await writeAuditLog({ userId: actorId, tableName: 'members', recordPk: memberId, action: 'archive', newValue: { is_active: false } });
  }
  return rowCount > 0;
}

export async function reactivateMember(memberId, actorId) {
  const before = await getMember(memberId);
  if (!before) return null;
  const { rowCount } = await pool.query(
    'UPDATE members SET is_active = true WHERE member_id = $1 AND is_active = false',
    [memberId]
  );
  if (rowCount > 0) {
    await writeAuditLog({ userId: actorId, tableName: 'members', recordPk: memberId, action: 'reactivate', oldValue: { is_active: false }, newValue: { is_active: true } });
  }
  return getMember(memberId);
}

export async function listMemberFingerprints(memberId) {
  const { rows } = await pool.query(
    `SELECT mf.fingerprint_id, mf.member_id, mf.device_id, mf.slot_id, d.name AS device_name, mf.created_at
     FROM member_fingerprints mf
     JOIN devices d ON d.device_id = mf.device_id
     WHERE mf.member_id = $1
     ORDER BY mf.fingerprint_id DESC`,
    [memberId]
  );
  return rows;
}

export async function addMemberFingerprint(memberId, { deviceId, slotId }, actorId) {
  const member = await getMember(memberId);
  if (!member) return null;
  const { rows } = await pool.query(
    `INSERT INTO member_fingerprints (member_id, device_id, slot_id)
     VALUES ($1, $2, $3)
     ON CONFLICT (device_id, slot_id) DO NOTHING
     RETURNING fingerprint_id, member_id, device_id, slot_id, created_at`,
    [memberId, deviceId, slotId]
  );
  if (rows.length === 0) {
    const err = new Error('Fingerprint slot already registered on this device');
    err.status = 409;
    throw err;
  }
  await writeAuditLog({ userId: actorId, tableName: 'member_fingerprints', recordPk: rows[0].fingerprint_id, action: 'create', newValue: rows[0] });
  return rows[0];
}
