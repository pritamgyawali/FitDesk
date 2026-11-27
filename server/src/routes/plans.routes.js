import { Router } from 'express';
import { z } from 'zod';
import asyncHandler from '../utils/asyncHandler.js';
import HttpError from '../utils/httpError.js';
import { requireAuth, requireRoles } from '../middleware/auth.js';
import * as plansService from '../services/plans.service.js';

const router = Router();
router.use(requireAuth);

const planSchema = z.object({
  name: z.string().min(1).max(80),
  durationDays: z.coerce.number().int().min(1).max(3650),
  price: z.coerce.number().min(0).max(99_999_999),
});

const planUpdateSchema = planSchema.partial();
const idParam = z.coerce.number().int().positive();

router.get(
  '/',
  asyncHandler(async (_req, res) => {
    res.json({ plans: await plansService.listPlans() });
  })
);

router.post(
  '/',
  requireRoles('owner', 'receptionist'),
  asyncHandler(async (req, res) => {
    res.status(201).json({ plan: await plansService.createPlan(planSchema.parse(req.body), req.user.id) });
  })
);

router.patch(
  '/:id',
  requireRoles('owner', 'receptionist'),
  asyncHandler(async (req, res) => {
    const plan = await plansService.updatePlan(idParam.parse(req.params.id), planUpdateSchema.parse(req.body), req.user.id);
    if (!plan) throw new HttpError(404, 'Plan not found');
    res.json({ plan });
  })
);

router.post(
  '/:id/reactivate',
  requireRoles('owner', 'receptionist'),
  asyncHandler(async (req, res) => {
    const plan = await plansService.setPlanActive(idParam.parse(req.params.id), true, req.user.id);
    if (!plan) throw new HttpError(404, 'Plan not found');
    res.json({ plan });
  })
);

router.post(
  '/:id/deactivate',
  requireRoles('owner', 'receptionist'),
  asyncHandler(async (req, res) => {
    const plan = await plansService.setPlanActive(idParam.parse(req.params.id), false, req.user.id);
    if (!plan) throw new HttpError(404, 'Plan not found');
    res.json({ plan });
  })
);

export default router;
