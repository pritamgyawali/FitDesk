import { Router } from 'express';
import { z } from 'zod';
import asyncHandler from '../utils/asyncHandler.js';
import HttpError from '../utils/httpError.js';
import { requireAuth, requireRoles } from '../middleware/auth.js';
import * as membershipsService from '../services/memberships.service.js';

const router = Router();
router.use(requireAuth);

const createSchema = z.object({
  memberId: z.coerce.number().int().positive(),
  planId: z.coerce.number().int().positive(),
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
});

const listQuerySchema = z.object({
  memberId: z.coerce.number().int().positive().optional(),
  status: z.preprocess((v) => (v === '' || v === undefined ? undefined : v), z.enum(['active', 'expired', 'paused', 'cancelled']).optional()),
  expiringWithinDays: z.coerce.number().int().min(1).max(365).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

const idParam = z.coerce.number().int().positive();

router.get(
  '/',
  asyncHandler(async (req, res) => {
    res.json(await membershipsService.listMemberships(listQuerySchema.parse(req.query)));
  })
);

router.post(
  '/',
  requireRoles('owner', 'receptionist'),
  asyncHandler(async (req, res) => {
    res.status(201).json({ membership: await membershipsService.createMembership(createSchema.parse(req.body)) });
  })
);

router.post(
  '/:id/pause',
  requireRoles('owner', 'receptionist'),
  asyncHandler(async (req, res) => {
    const membership = await membershipsService.pauseMembership(idParam.parse(req.params.id), req.user.id);
    if (!membership) throw new HttpError(409, 'Membership cannot be paused');
    res.json({ membership });
  })
);

router.post(
  '/:id/resume',
  requireRoles('owner', 'receptionist'),
  asyncHandler(async (req, res) => {
    res.json({ membership: await membershipsService.resumeMembership(idParam.parse(req.params.id), req.user.id) });
  })
);

router.delete(
  '/:id',
  requireRoles('owner', 'receptionist'),
  asyncHandler(async (req, res) => {
    const reason = typeof req.body?.reason === 'string' ? req.body.reason.slice(0, 500) : undefined;
    const membership = await membershipsService.cancelMembership(idParam.parse(req.params.id), { actorId: req.user.id, reason });
    if (!membership) throw new HttpError(404, 'Membership not found or already cancelled');
    res.json({ ok: true, membership });
  })
);

export default router;
