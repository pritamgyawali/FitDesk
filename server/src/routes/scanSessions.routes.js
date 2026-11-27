import { Router } from 'express';
import { z } from 'zod';
import asyncHandler from '../utils/asyncHandler.js';
import HttpError from '../utils/httpError.js';
import { requireAuth, requireRoles } from '../middleware/auth.js';
import * as scanSessionsService from '../services/scanSessions.service.js';

const router = Router();
router.use(requireAuth);
router.use(requireRoles('owner', 'receptionist'));

const idParam = z.coerce.number().int().positive();

router.post('/', asyncHandler(async (req, res) => {
  const data = z.object({
    deviceId: z.coerce.number().int().positive(),
    credentialType: z.enum(['rfid', 'fingerprint']),
    targetType: z.enum(['member', 'user']),
    targetId: z.coerce.number().int().positive().optional(),
  }).parse(req.body);
  const session = await scanSessionsService.createScanSession(data, req.user.id);
  res.status(201).json({ session });
}));

router.get('/:id', asyncHandler(async (req, res) => {
  const session = await scanSessionsService.getScanSession(idParam.parse(req.params.id));
  if (!session) throw new HttpError(404, 'Scan session not found');
  res.json({ session });
}));

router.post('/:id/cancel', asyncHandler(async (req, res) => {
  const session = await scanSessionsService.cancelScanSession(idParam.parse(req.params.id));
  if (!session) throw new HttpError(404, 'Scan session not found or not pending');
  res.json({ session });
}));

export default router;