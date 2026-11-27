import { Router } from 'express';
import { z } from 'zod';
import asyncHandler from '../utils/asyncHandler.js';
import { requireAuth, requireRoles } from '../middleware/auth.js';
import { pool, ownerQuery } from '../db/pool.js';

const router = Router();
router.use(requireAuth);
router.use(requireRoles('owner', 'receptionist'));

router.get('/', asyncHandler(async (req, res) => {
  const q = z.object({ limit: z.coerce.number().int().min(1).max(100).default(25), offset: z.coerce.number().int().min(0).default(0) }).strict().parse(req.query);
  const { rows } = await pool.query(
    `SELECT a.audit_id, a.user_id, a.admin_id, a.table_name, a.record_pk, a.action, a.old_value, a.new_value, a.timestamp,
            u.name AS user_name
     FROM audit_logs a
     LEFT JOIN users u ON u.user_id = a.user_id
     ORDER BY a.timestamp DESC, a.audit_id DESC
     LIMIT $1 OFFSET $2`,
    [q.limit, q.offset]
  );
  const adminIds = [...new Set(rows.map((r) => r.admin_id).filter(Boolean))];
  let adminNames = new Map();
  if (adminIds.length) {
    const admins = await ownerQuery('SELECT admin_id, name FROM admins WHERE admin_id = ANY($1::int[])', [adminIds]);
    adminNames = new Map(admins.rows.map((a) => [a.admin_id, a.name]));
  }
  res.json({ logs: rows.map((r) => ({ ...r, admin_name: r.admin_id ? (adminNames.get(r.admin_id) ?? null) : null })) });
}));

export default router;
