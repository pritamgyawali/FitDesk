import { pool } from '../db/pool.js';
import logger from './logger.js';

export async function writeAuditLog({ userId, adminId, tableName, recordPk, action, oldValue, newValue }, client = pool) {
  try {
    await client.query(
      `INSERT INTO audit_logs (user_id, admin_id, table_name, record_pk, action, old_value, new_value)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [
        userId ?? null,
        adminId ?? null,
        tableName,
        String(recordPk),
        action,
        oldValue == null ? null : JSON.stringify(oldValue),
        newValue == null ? null : JSON.stringify(newValue),
      ]
    );
  } catch (err) {
    logger.error({ err, tableName, recordPk, action }, 'Failed to write audit log');
  }
}