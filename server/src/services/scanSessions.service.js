import { pool } from '../db/pool.js';
import HttpError from '../utils/httpError.js';

async function expireOldSessions() {
  await pool.query(
    `UPDATE scan_sessions
     SET status = 'expired', updated_at = CURRENT_TIMESTAMP
     WHERE status = 'pending' AND expires_at <= CURRENT_TIMESTAMP`
  );
}

export async function createScanSession({ deviceId, credentialType, targetType, targetId }, actorId) {
  await expireOldSessions();

  const device = await pool.query('SELECT device_id, is_active FROM devices WHERE device_id = $1', [deviceId]);
  if (device.rows.length === 0) throw new HttpError(404, 'Device not found');
  if (!device.rows[0].is_active) throw new HttpError(409, 'Device is inactive');

  // Cancel any existing pending session for this device to keep "next scan from this device" semantics clear.
  await pool.query(
    `UPDATE scan_sessions SET status = 'cancelled', updated_at = CURRENT_TIMESTAMP
     WHERE device_id = $1 AND status = 'pending'`,
    [deviceId]
  );

  const { rows } = await pool.query(
    `INSERT INTO scan_sessions (device_id, credential_type, target_type, target_id, status, created_by, expires_at)
     VALUES ($1, $2, $3, $4, 'pending', $5, CURRENT_TIMESTAMP + INTERVAL '2 minutes')
     RETURNING scan_session_id, device_id, credential_type, target_type, target_id, status, captured_credential, conflict_reason, expires_at, created_at`,
    [deviceId, credentialType, targetType, targetId ?? null, actorId ?? null]
  );
  return rows[0];
}

export async function getScanSession(scanSessionId) {
  await expireOldSessions();
  const { rows } = await pool.query(
    `SELECT scan_session_id, device_id, credential_type, target_type, target_id, status, captured_credential, conflict_reason, expires_at, created_at
     FROM scan_sessions WHERE scan_session_id = $1`,
    [scanSessionId]
  );
  return rows[0] ?? null;
}

export async function cancelScanSession(scanSessionId) {
  const { rows } = await pool.query(
    `UPDATE scan_sessions SET status = 'cancelled', updated_at = CURRENT_TIMESTAMP
     WHERE scan_session_id = $1 AND status = 'pending'
     RETURNING scan_session_id, status`,
    [scanSessionId]
  );
  return rows[0] ?? null;
}

export async function findPendingSessionForDevice(deviceId, credentialType) {
  await expireOldSessions();
  const { rows } = await pool.query(
    `SELECT scan_session_id, device_id, credential_type, target_type, target_id, status
     FROM scan_sessions
     WHERE device_id = $1 AND credential_type = $2 AND status = 'pending' AND expires_at > CURRENT_TIMESTAMP
     ORDER BY scan_session_id DESC
     LIMIT 1`,
    [deviceId, credentialType]
  );
  return rows[0] ?? null;
}

export async function markScanSessionCaptured(scanSessionId, credential) {
  const { rows } = await pool.query(
    `UPDATE scan_sessions
     SET status = 'captured', captured_credential = $2, updated_at = CURRENT_TIMESTAMP
     WHERE scan_session_id = $1 AND status = 'pending'
     RETURNING scan_session_id, status, captured_credential`,
    [scanSessionId, String(credential)]
  );
  return rows[0] ?? null;
}

export async function markScanSessionConflict(scanSessionId, credential, reason) {
  const { rows } = await pool.query(
    `UPDATE scan_sessions
     SET status = 'conflict', captured_credential = $2, conflict_reason = $3, updated_at = CURRENT_TIMESTAMP
     WHERE scan_session_id = $1 AND status = 'pending'
     RETURNING scan_session_id, status, captured_credential, conflict_reason`,
    [scanSessionId, String(credential), reason]
  );
  return rows[0] ?? null;
}