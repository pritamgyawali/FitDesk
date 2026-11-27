import { Router } from 'express';
import { z } from 'zod';
import asyncHandler from '../utils/asyncHandler.js';
import HttpError from '../utils/httpError.js';
import { requireAdmin, requireAdminGym, requireStepUp } from '../middleware/adminAuth.js';
import { actorFromReq } from '../utils/roleAuthority.js';
import * as adminUsersService from '../services/adminUsers.service.js';
import * as devicesService from '../services/devices.service.js';
import * as membersService from '../services/members.service.js';
import * as paymentsService from '../services/payments.service.js';
import * as attendanceService from '../services/attendance.service.js';
import * as membershipsService from '../services/memberships.service.js';
import { pool, withTenant, ownerQuery } from '../db/pool.js';
import { writeAuditLog } from '../utils/audit.js';

const router = Router();
router.use(requireAdmin);

router.get('/gyms', asyncHandler(async (req, res) => {
  const { rows } = await pool.query('SELECT * FROM public.admin_list_accessible_gyms($1)', [req.admin.id]);
  res.json({ gyms: rows });
}));

// All routes below require a valid assigned gym context.
router.use(requireAdminGym);

router.get('/overview', asyncHandler(async (_req, res) => {
  const [members, todayAttendance, expiring, devices] = await Promise.all([
    pool.query('SELECT COUNT(*)::int AS count FROM members WHERE is_active = true'),
    pool.query('SELECT COUNT(*)::int AS count FROM attendance WHERE date = CURRENT_DATE'),
    pool.query(`SELECT COUNT(*)::int AS count FROM memberships WHERE expiry_date BETWEEN CURRENT_DATE AND CURRENT_DATE + INTERVAL '7 days' AND cancelled_at IS NULL AND is_paused = false`),
    pool.query(`SELECT COUNT(*)::int AS total, COUNT(*) FILTER (WHERE last_seen_at >= NOW() - INTERVAL '2 minutes')::int AS online FROM devices WHERE is_active = true`),
  ]);
  res.json({
    overview: {
      activeMembers: members.rows[0].count,
      todayAttendance: todayAttendance.rows[0].count,
      expiringSoon: expiring.rows[0].count,
      devicesTotal: devices.rows[0].total,
      devicesOnline: devices.rows[0].online,
    },
  });
}));

// Users (owners/receptionist/trainer) - admin only
router.get('/users', asyncHandler(async (_req, res) => {
  res.json({ users: await adminUsersService.listUsers() });
}));

router.post('/users', asyncHandler(async (req, res) => {
  const data = z.object({
    name: z.string().min(2).max(120),
    email: z.string().email(),
    phone: z.string().max(20).optional(),
    role: z.enum(['owner', 'receptionist', 'trainer']),
    password: z.string().min(8).max(72).optional(),
  }).parse(req.body);
  const out = await adminUsersService.createUser(data, actorFromReq(req));
  res.status(201).json(out);
}));

router.patch('/users/:id', asyncHandler(async (req, res) => {
  const userId = z.coerce.number().int().positive().parse(req.params.id);
  const data = z.object({
    name: z.string().min(2).max(120).optional(),
    email: z.string().email().optional(),
    phone: z.string().max(20).nullable().optional(),
    role: z.enum(['owner', 'receptionist', 'trainer']).optional(),
    isActive: z.boolean().optional(),
  }).parse(req.body);
  res.json({ user: await adminUsersService.updateUser(userId, data, actorFromReq(req)) });
}));

router.post('/users/:id/reactivate', asyncHandler(async (req, res) => {
  const userId = z.coerce.number().int().positive().parse(req.params.id);
  const user = await adminUsersService.reactivateUser(userId, actorFromReq(req));
  res.json({ user });
}));

router.post('/users/:id/reset-password', requireStepUp, asyncHandler(async (req, res) => {
  const userId = z.coerce.number().int().positive().parse(req.params.id);
  const out = await adminUsersService.resetUserPassword(userId, actorFromReq(req));
  res.json(out);
}));

// Devices - admin only
router.get('/devices', asyncHandler(async (_req, res) => {
  res.json({ devices: await devicesService.listDevices() });
}));

router.post('/devices', asyncHandler(async (req, res) => {
  if (req.admin.adminType === 'franchise') throw new HttpError(403, 'Franchise admins cannot create devices');
  const { name } = z.object({ name: z.string().min(1).max(120) }).parse(req.body);
  const device = await devicesService.createDevice({ name }, { adminId: req.admin.id, gymId: req.gymId });
  res.status(201).json({ device });
}));

router.patch('/devices/:id', asyncHandler(async (req, res) => {
  const id = z.coerce.number().int().positive().parse(req.params.id);
  const data = z.object({ name: z.string().min(1).max(120).optional(), isActive: z.boolean().optional() }).parse(req.body);
  let device = null;
  if (data.name !== undefined) device = await devicesService.renameDevice(id, data.name, { adminId: req.admin.id, gymId: req.gymId });
  if (data.isActive !== undefined) device = await devicesService.setDeviceActive(id, data.isActive, { adminId: req.admin.id, gymId: req.gymId });
  if (!device) throw new HttpError(404, 'Device not found');
  res.json({ device });
}));

router.post('/devices/:id/regenerate-secret', requireStepUp, asyncHandler(async (req, res) => {
  if (req.admin.adminType === 'franchise') throw new HttpError(403, 'Franchise admins cannot regenerate device secrets');
  const id = z.coerce.number().int().positive().parse(req.params.id);
  const device = await devicesService.regenerateDeviceSecret(id, { adminId: req.admin.id, gymId: req.gymId });
  if (!device) throw new HttpError(404, 'Device not found');
  res.json({ device });
}));

// Read-only views (strict validation)
const pageLimit = { page: z.coerce.number().int().min(1).default(1), limit: z.coerce.number().int().min(1).max(100).default(25) };
router.get('/members', asyncHandler(async (req, res) => {
  const q = z.object({ search: z.string().max(120).optional(), status: z.enum(['active','inactive']).optional(), ...pageLimit }).strict().parse(req.query);
  res.json(await membersService.listMembers(q));
}));
router.get('/memberships', asyncHandler(async (req, res) => {
  const q = z.object({ memberId: z.coerce.number().int().positive().optional(), status: z.string().max(30).optional(), ...pageLimit }).strict().parse(req.query);
  res.json(await membershipsService.listMemberships(q));
}));
router.get('/payments', asyncHandler(async (req, res) => {
  const q = z.object({ memberId: z.coerce.number().int().positive().optional(), status: z.string().max(30).optional(), ...pageLimit }).strict().parse(req.query);
  res.json(await paymentsService.listPayments(q));
}));
router.get('/attendance', asyncHandler(async (req, res) => {
  const q = z.object({ date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(), memberId: z.coerce.number().int().positive().optional(), ...pageLimit }).strict().parse(req.query);
  res.json(await attendanceService.listAttendance(q));
}));

router.get('/audit-logs', asyncHandler(async (req, res) => {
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