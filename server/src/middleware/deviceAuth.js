import crypto from 'node:crypto';
import { pool, withTenant } from '../db/pool.js';
import asyncHandler from '../utils/asyncHandler.js';
import HttpError from '../utils/httpError.js';
import logger from '../utils/logger.js';

function sha256Hex(value) {
  return crypto.createHash('sha256').update(value).digest('hex');
}

export const requireDevice = asyncHandler(async (req, _res, next) => {
  const auth = req.headers.authorization ?? '';
  const match = auth.match(/^Bearer\s+(.+)$/i);
  const secret = match?.[1]?.trim();
  if (!secret) throw new HttpError(401, 'Device authentication required');

  const secretHash = sha256Hex(secret);

  const { rows } = await pool.query(
    `SELECT d.device_id, d.gym_id, d.name, d.is_active, g.is_active AS gym_active
     FROM devices d
     JOIN gyms g ON g.gym_id = d.gym_id
     WHERE d.secret_hash = $1`,
    [secretHash]
  );

  const device = rows[0];
  if (!device || !device.is_active || !device.gym_active) {
    throw new HttpError(401, 'Invalid or inactive device');
  }

  try {
    await pool.query('UPDATE devices SET last_seen_at = CURRENT_TIMESTAMP WHERE device_id = $1', [device.device_id]);
  } catch (err) {
    logger.warn({ err, deviceId: device.device_id }, 'Failed to update device last_seen_at');
  }

  req.device = {
    id: device.device_id,
    gymId: device.gym_id,
    name: device.name,
  };

  // Never trust gym_id from device payload.
  if (req.body && typeof req.body === 'object' && 'gym_id' in req.body) {
    delete req.body.gym_id;
  }

  return withTenant(device.gym_id, () => next());
});