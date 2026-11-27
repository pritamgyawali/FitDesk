import { Router } from 'express';
import jwt from 'jsonwebtoken';
import asyncHandler from '../utils/asyncHandler.js';
import HttpError from '../utils/httpError.js';
import env from '../config/env.js';
import { pool } from '../db/pool.js';
import { COOKIE_OPTIONS } from '../middleware/auth.js';
import { requireAuth } from '../middleware/auth.js';
import { getServiceStatusForGym, resolveAccountForGym, getServiceInvoiceForAccount } from '../services/serviceBilling.service.js';

const router = Router();

router.get('/', asyncHandler(async (req, res) => {
  // Franchise admin path (uses admin cookie + X-Gym-Id)
  const adminToken = req.cookies?.[env.ADMIN_COOKIE_NAME];
  if (adminToken) {
    let payload;
    try { payload = jwt.verify(adminToken, env.JWT_SECRET); } catch { throw new HttpError(401, 'Invalid or expired session'); }
    if (payload.typ !== 'admin') throw new HttpError(403, 'Admin access required');
    const { rows } = await pool.query('SELECT * FROM public.admin_get_by_id($1)', [payload.sub]);
    const admin = rows[0];
    if (!admin || !admin.is_active) throw new HttpError(401, 'Account inactive');
    if (Number(payload.tv ?? 0) !== Number(admin.token_version ?? 0)) throw new HttpError(401, 'Session is no longer valid');
    if (admin.admin_type !== 'franchise' && admin.admin_type !== 'platform') throw new HttpError(403, 'Forbidden');

    const gymId = Number(req.headers['x-gym-id']);
    if (!Number.isInteger(gymId) || gymId <= 0) throw new HttpError(400, 'X-Gym-Id header is required');
    const { rows: access } = await pool.query('SELECT public.resolve_gym_access($1, $2) AS ok', [admin.admin_id, gymId]);
    if (!access[0]?.ok) throw new HttpError(403, 'You do not have access to this gym');

    // Franchise admin gets franchise-level view; for platform admin, return detailed too.
    const status = await getServiceStatusForGym(gymId, { role: admin.admin_type === 'franchise' ? 'franchise_admin' : 'owner' });
    return res.json({ status });
  }

  // Normal gym user path
  return requireAuth(req, res, async () => {
    const status = await getServiceStatusForGym(req.user.gymId, { role: req.user.role });
    return res.json({ status });
  });
}));

router.get('/invoices/:id', asyncHandler(async (req, res) => {
  const invoiceId = Number(req.params.id);
  if (!Number.isInteger(invoiceId) || invoiceId <= 0) throw new HttpError(400, 'Invalid invoice id');
  const adminToken = req.cookies?.[env.ADMIN_COOKIE_NAME];
  if (adminToken) {
    let payload;
    try { payload = jwt.verify(adminToken, env.JWT_SECRET); } catch { throw new HttpError(401, 'Invalid or expired session'); }
    if (payload.typ !== 'admin') throw new HttpError(403, 'Admin access required');
    const { rows } = await pool.query('SELECT * FROM public.admin_get_by_id($1)', [payload.sub]);
    const admin = rows[0];
    if (!admin || !admin.is_active) throw new HttpError(401, 'Account inactive');
    if (Number(payload.tv ?? 0) !== Number(admin.token_version ?? 0)) throw new HttpError(401, 'Session is no longer valid');
    const gymId = Number(req.headers['x-gym-id']);
    if (!Number.isInteger(gymId) || gymId <= 0) throw new HttpError(400, 'X-Gym-Id header is required');
    const { rows: access } = await pool.query('SELECT public.resolve_gym_access($1, $2) AS ok', [admin.admin_id, gymId]);
    if (!access[0]?.ok) throw new HttpError(403, 'You do not have access to this gym');
    const acct = await resolveAccountForGym(gymId);
    if (!acct?.account_id) throw new HttpError(404, 'Billing account not found');
    // franchise admin allowed for their franchise; platform admin should use admin billing route but allow
    return res.json(await getServiceInvoiceForAccount(acct.account_id, invoiceId));
  }

  return requireAuth(req, res, async () => {
    if (req.user.role !== 'owner') throw new HttpError(403, 'Forbidden');
    const acct = await resolveAccountForGym(req.user.gymId);
    if (!acct?.account_id) throw new HttpError(404, 'Billing account not found');
    // outlet owner in franchise cannot see franchise-wide invoices
    if (acct.franchise_id) throw new HttpError(403, 'Invoice access not allowed for outlet owners');
    return res.json(await getServiceInvoiceForAccount(acct.account_id, invoiceId));
  });
}));

export default router;