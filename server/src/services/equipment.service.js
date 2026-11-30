import { pool } from '../db/pool.js';
import { writeAuditLog } from '../utils/audit.js';

export async function listEquipment({ page = 1, limit = 20 }) {
  const [dataRes, countRes] = await Promise.all([
    pool.query(
      `SELECT equipment_id, name, category, vendor, purchase_date::text AS purchase_date, warranty_expiry::text AS warranty_expiry,
              status, location, next_service_due::text AS next_service_due
       FROM equipment
       ORDER BY next_service_due ASC NULLS LAST, equipment_id DESC
       LIMIT $1 OFFSET $2`,
      [limit, (page - 1) * limit]
    ),
    pool.query('SELECT COUNT(*)::int AS total FROM equipment'),
  ]);
  return { equipment: dataRes.rows, total: countRes.rows[0].total, page, limit };
}

export async function createEquipment(data, actorId) {
  const { rows } = await pool.query(
    `INSERT INTO equipment (name, category, vendor, purchase_date, warranty_expiry, status, location, next_service_due)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
     RETURNING equipment_id, name, category, vendor, purchase_date::text AS purchase_date, warranty_expiry::text AS warranty_expiry,
               status, location, next_service_due::text AS next_service_due`,
    [data.name.trim(), data.category ?? null, data.vendor ?? null, data.purchaseDate ?? null, data.warrantyExpiry ?? null, data.status, data.location ?? null, data.nextServiceDue ?? null]
  );
  await writeAuditLog({ userId: actorId, tableName: 'equipment', recordPk: rows[0].equipment_id, action: 'create', newValue: rows[0] });
  return rows[0];
}

export async function updateEquipment(equipmentId, data, actorId) {
  const existing = await pool.query('SELECT * FROM equipment WHERE equipment_id = $1', [equipmentId]);
  if (existing.rows.length === 0) return null;
  const before = existing.rows[0];
  const fields = [];
  const params = [equipmentId];
  const map = { name: 'name', category: 'category', vendor: 'vendor', purchaseDate: 'purchase_date', warrantyExpiry: 'warranty_expiry', status: 'status', location: 'location', nextServiceDue: 'next_service_due' };
  for (const [k, col] of Object.entries(map)) {
    if (data[k] !== undefined) { params.push(data[k]); fields.push(`${col} = $${params.length}`); }
  }
  if (fields.length === 0) return before;
  const { rows } = await pool.query(
    `UPDATE equipment SET ${fields.join(', ')} WHERE equipment_id = $1
     RETURNING equipment_id, name, category, vendor, purchase_date::text AS purchase_date, warranty_expiry::text AS warranty_expiry,
               status, location, next_service_due::text AS next_service_due`,
    params
  );
  await writeAuditLog({ userId: actorId, tableName: 'equipment', recordPk: equipmentId, action: 'update', oldValue: before, newValue: rows[0] });
  return rows[0];
}

export async function listMaintenanceLogs({ equipmentId, page = 1, limit = 20 }) {
  const conditions = ['1=1'];
  const params = [];
  if (equipmentId) { params.push(equipmentId); conditions.push(`ml.equipment_id = $${params.length}`); }
  const where = conditions.join(' AND ');
  const [dataRes, countRes] = await Promise.all([
    pool.query(
      `SELECT ml.log_id, ml.equipment_id, e.name AS equipment_name, ml.maintenance_date::text AS maintenance_date,
              ml.type, ml.details, ml.performed_by, ml.cost
       FROM equipment_maintenance_logs ml
       JOIN equipment e ON e.equipment_id = ml.equipment_id
       WHERE ${where}
       ORDER BY ml.maintenance_date DESC, ml.log_id DESC
       LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
      [...params, limit, (page - 1) * limit]
    ),
    pool.query(`SELECT COUNT(*)::int AS total FROM equipment_maintenance_logs ml WHERE ${where}`, params),
  ]);
  return { logs: dataRes.rows, total: countRes.rows[0].total, page, limit };
}

export async function createMaintenanceLog(data, actorId) {
  const eqRes = await pool.query('SELECT equipment_id, name, next_service_due FROM equipment WHERE equipment_id = $1', [data.equipmentId]);
  if (eqRes.rows.length === 0) return null;
  const equipment = eqRes.rows[0];

  const { rows } = await pool.query(
    `INSERT INTO equipment_maintenance_logs (equipment_id, maintenance_date, type, details, performed_by, cost)
     VALUES ($1,$2,$3,$4,$5,$6)
     RETURNING log_id, equipment_id, maintenance_date::text AS maintenance_date, type, details, performed_by, cost`,
    [data.equipmentId, data.maintenanceDate, data.type, data.details ?? null, data.performedBy ?? null, data.cost ?? null]
  );
  const log = rows[0];

  if (data.nextServiceDue) {
    await pool.query('UPDATE equipment SET next_service_due = $2 WHERE equipment_id = $1', [data.equipmentId, data.nextServiceDue]);
  }

  if (data.cost !== undefined && data.cost !== null && Number(data.cost) > 0) {
    await pool.query(
      `INSERT INTO expenses (category, amount, expense_date, vendor, notes, reference_code, created_by)
       VALUES ('maintenance', $1, $2, $3, $4, $5, $6)`,
      [
        data.cost,
        data.maintenanceDate,
        data.performedBy ?? equipment.name,
        `Maintenance for ${equipment.name}${data.details ? `: ${data.details}` : ''}`,
        `maint-log:${log.log_id}`,
        actorId ?? null,
      ]
    );
  }

  await writeAuditLog({ userId: actorId, tableName: 'equipment_maintenance_logs', recordPk: log.log_id, action: 'create', newValue: log });
  return { ...log, equipment_name: equipment.name };
}