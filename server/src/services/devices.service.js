import crypto from 'node:crypto';
import { pool } from '../db/pool.js';
import { writeAuditLog } from '../utils/audit.js';

function sha256Hex(value) {
  return crypto.createHash('sha256').update(value).digest('hex');
}

export async function listDevices() {
  await pool.query(
    `UPDATE device_enrollments
     SET status = 'expired', updated_at = CURRENT_TIMESTAMP
     WHERE status IN ('pending', 'captured', 'conflict') AND expires_at <= CURRENT_TIMESTAMP`
  ).catch(() => {});
  const { rows } = await pool.query(
    `SELECT d.device_id, d.name, d.is_active, d.last_seen_at, d.created_at,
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
     ORDER BY d.device_id DESC`
  );
  return rows.map((d) => ({
    device_id: d.device_id,
    name: d.name,
    is_active: d.is_active,
    last_seen_at: d.last_seen_at,
    created_at: d.created_at,
    online: Boolean(d.online),
    active_enrollment: d.active_enrollment_id ? {
      enrollment_id: d.active_enrollment_id,
      type: d.active_enrollment_type,
      expires_at: d.active_enrollment_expires_at,
    } : null,
  }));
}

export async function createDevice({ name }, { userId, adminId, gymId } = {}) {
  const secret = crypto.randomBytes(32).toString('hex');
  const secretHash = sha256Hex(secret);
  const { rows } = await pool.query(
    `INSERT INTO devices (name, secret_hash, is_active, created_by_admin_id)
     VALUES ($1, $2, true, $3)
     RETURNING device_id, name, is_active, last_seen_at, created_at`,
    [name.trim(), secretHash, adminId ?? null]
  );
  const device = rows[0];
  await writeAuditLog({ userId, adminId, tableName: 'devices', recordPk: device.device_id, action: 'create', newValue: { gym_id: gymId ?? null, device_id: device.device_id, name: device.name, is_active: device.is_active } });
  return { ...device, secret };
}

export async function renameDevice(deviceId, name, { userId, adminId, gymId } = {}) {
  const beforeRes = await pool.query('SELECT device_id, name, is_active FROM devices WHERE device_id=$1', [deviceId]);
  if (beforeRes.rows.length === 0) return null;
  const before = beforeRes.rows[0];
  const { rows } = await pool.query(
    `UPDATE devices SET name = $2 WHERE device_id = $1 RETURNING device_id, name, is_active`,
    [deviceId, name.trim()]
  );
  await writeAuditLog({ userId, adminId, tableName: 'devices', recordPk: deviceId, action: 'rename', oldValue: { gym_id: gymId ?? null, device_id: deviceId, name: before.name, is_active: before.is_active }, newValue: { gym_id: gymId ?? null, device_id: deviceId, name: rows[0].name, is_active: rows[0].is_active } });
  return rows[0];
}

export async function setDeviceActive(deviceId, isActive, { userId, adminId, gymId } = {}) {
  const beforeRes = await pool.query('SELECT device_id, name, is_active FROM devices WHERE device_id=$1', [deviceId]);
  if (beforeRes.rows.length === 0) return null;
  const before = beforeRes.rows[0];
  const { rows } = await pool.query(
    `UPDATE devices SET is_active = $2 WHERE device_id = $1 RETURNING device_id, name, is_active`,
    [deviceId, Boolean(isActive)]
  );
  await writeAuditLog({ userId, adminId, tableName: 'devices', recordPk: deviceId, action: isActive ? 'activate' : 'deactivate', oldValue: { gym_id: gymId ?? null, device_id: deviceId, name: before.name, is_active: before.is_active }, newValue: { gym_id: gymId ?? null, device_id: deviceId, name: rows[0].name, is_active: rows[0].is_active } });
  return rows[0];
}

export async function deactivateDevice(deviceId, actorId) {
  return setDeviceActive(deviceId, false, { userId: actorId });
}

export async function regenerateDeviceSecret(deviceId, { userId, adminId, gymId } = {}) {
  const beforeRes = await pool.query('SELECT device_id, name, is_active FROM devices WHERE device_id=$1', [deviceId]);
  if (beforeRes.rows.length === 0) return null;
  const before = beforeRes.rows[0];
  const secret = crypto.randomBytes(32).toString('hex');
  const secretHash = sha256Hex(secret);
  const { rows } = await pool.query(
    `UPDATE devices SET secret_hash = $2 WHERE device_id = $1 RETURNING device_id, name, is_active`,
    [deviceId, secretHash]
  );
  await writeAuditLog({ userId, adminId, tableName: 'devices', recordPk: deviceId, action: 'regenerate_secret', oldValue: { gym_id: gymId ?? null, device_id: deviceId, name: before.name, is_active: before.is_active }, newValue: { gym_id: gymId ?? null, device_id: deviceId, name: rows[0].name, is_active: rows[0].is_active, regenerated: true } });
  return { ...rows[0], secret };
}