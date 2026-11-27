import { Router } from 'express';
import { z } from 'zod';
import asyncHandler from '../utils/asyncHandler.js';
import HttpError from '../utils/httpError.js';
import { requireAdmin, requireStepUp } from '../middleware/adminAuth.js';
import * as platformService from '../services/platform.service.js';

const router = Router();
router.use(requireAdmin);

function platformOnly(req, _res, next) {
  if (req.admin?.adminType !== 'platform') return next(new HttpError(403, 'Platform admin required'));
  next();
}

router.get('/admins', asyncHandler(async (req, res) => {
  res.json({ admins: await platformService.listAdmins(req.admin.id) });
}));

router.get('/franchises', platformOnly, asyncHandler(async (req, res) => {
  res.json({ franchises: await platformService.listFranchises(req.admin.id) });
}));

router.get('/gyms', platformOnly, asyncHandler(async (req, res) => {
  res.json({ gyms: await platformService.listGyms(req.admin.id) });
}));

router.get('/franchises/:id/detail', platformOnly, asyncHandler(async (req, res) => {
  const id = z.coerce.number().int().positive().parse(req.params.id);
  res.json(await platformService.getFranchiseDetail(req.admin.id, id));
}));

router.get('/gyms/:id/detail', platformOnly, asyncHandler(async (req, res) => {
  const id = z.coerce.number().int().positive().parse(req.params.id);
  res.json(await platformService.getGymDetail(req.admin.id, id));
}));

router.post('/franchises', platformOnly, requireStepUp, asyncHandler(async (req, res) => {
  const data = z.object({ name: z.string().min(2).max(120), slug: z.string().min(2).max(120), trialDays: z.coerce.number().int().min(0).max(365).optional() }).parse(req.body);
  res.status(201).json({ franchise: await platformService.createFranchise(req.admin.id, data, req.ip) });
}));

router.post('/gyms', platformOnly, requireStepUp, asyncHandler(async (req, res) => {
  const data = z.object({
    name: z.string().min(2).max(120),
    slug: z.string().min(2).max(120),
    franchiseId: z.coerce.number().int().positive().nullable().optional(),
    newFranchise: z.object({ name: z.string().min(2).max(120), slug: z.string().min(2).max(120) }).optional(),
    owner: z.object({ name: z.string().min(2), email: z.string().email(), phone: z.string().optional(), password: z.string().min(8).max(72).optional() }).optional(),
    device: z.object({ name: z.string().min(1).max(120) }).optional(),
    trialDays: z.coerce.number().int().min(0).max(365).optional(),
  }).parse(req.body);
  res.status(201).json(await platformService.createGymWithOwner(req.admin.id, data, req.ip));
}));

router.post('/gyms/:id/transfer', platformOnly, requireStepUp, asyncHandler(async (req, res) => {
  const gymId = z.coerce.number().int().positive().parse(req.params.id);
  const data = z.object({
    franchiseId: z.coerce.number().int().positive().nullable().optional(),
    newFranchise: z.object({ name: z.string().min(2).max(120), slug: z.string().min(2).max(120) }).optional(),
  }).parse(req.body);
  const result = await platformService.transferGym(req.admin.id, { gymId, ...data }, req.ip);
  res.json({ gym: result, billingWarning: result.billingWarning });
}));

router.post('/gyms/:id/active', platformOnly, requireStepUp, asyncHandler(async (req, res) => {
  const gymId = z.coerce.number().int().positive().parse(req.params.id);
  const { isActive } = z.object({ isActive: z.boolean() }).parse(req.body);
  res.json({ gym: await platformService.setGymActive(req.admin.id, { gymId, isActive }, req.ip) });
}));

router.post('/admins', platformOnly, requireStepUp, asyncHandler(async (req, res) => {
  const data = z.object({
    name: z.string().min(2).max(120),
    email: z.string().email(),
    adminType: z.enum(['platform', 'franchise']),
    franchiseId: z.coerce.number().int().positive().optional(),
    newFranchise: z.object({ name: z.string().min(2).max(120), slug: z.string().min(2).max(120) }).optional(),
    password: z.string().min(8).max(72).optional(),
  }).parse(req.body);
  res.status(201).json(await platformService.createAdmin(req.admin.id, data, req.ip));
}));

router.post('/admins/:id/reset-password', platformOnly, requireStepUp, asyncHandler(async (req, res) => {
  const id = z.coerce.number().int().positive().parse(req.params.id);
  res.json(await platformService.resetFranchiseAdminPassword(req.admin.id, id, req.ip));
}));

router.post('/admins/:id/active', platformOnly, requireStepUp, asyncHandler(async (req, res) => {
  const id = z.coerce.number().int().positive().parse(req.params.id);
  const { isActive } = z.object({ isActive: z.boolean() }).parse(req.body);
  res.json({ admin: await platformService.setFranchiseAdminActive(req.admin.id, id, isActive, req.ip) });
}));

router.post('/admins/:id/move-franchise', platformOnly, requireStepUp, asyncHandler(async (req, res) => {
  const id = z.coerce.number().int().positive().parse(req.params.id);
  const { franchiseId } = z.object({ franchiseId: z.coerce.number().int().positive() }).parse(req.body);
  res.json({ admin: await platformService.moveFranchiseAdmin(req.admin.id, id, { franchiseId }, req.ip) });
}));

router.get('/audit-logs', platformOnly, asyncHandler(async (req, res) => {
  const q = z.object({ limit: z.coerce.number().int().min(1).max(200).default(50), offset: z.coerce.number().int().min(0).default(0) }).parse(req.query);
  res.json({ logs: await platformService.listPlatformAuditLogs(req.admin.id, q) });
}));

export default router;