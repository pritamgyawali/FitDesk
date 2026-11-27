import { Router } from 'express';
import { z } from 'zod';
import asyncHandler from '../utils/asyncHandler.js';
import HttpError from '../utils/httpError.js';
import { requireAuth, requireRoles } from '../middleware/auth.js';
import * as enrollmentsService from '../services/enrollments.service.js';

const router = Router();
router.use(requireAuth);
router.use(requireRoles('owner', 'receptionist'));

const idParam = z.coerce.number().int().positive();

router.get('/devices', asyncHandler(async (_req, res) => {
  res.json({ devices: await enrollmentsService.listDevicesForEnrollment() });
}));

router.post('/', asyncHandler(async (req, res) => {
  const data = z.object({
    device_id: z.coerce.number().int().positive(),
    type: z.enum(['rfid', 'fingerprint']),
    member_id: z.coerce.number().int().positive().optional().nullable(),
  }).parse(req.body);
  const enrollment = await enrollmentsService.createEnrollment({
    deviceId: data.device_id,
    type: data.type,
    memberId: data.member_id ?? null,
  }, req.user.id);
  res.status(201).json({ enrollment });
}));

router.get('/:id', asyncHandler(async (req, res) => {
  const enrollment = await enrollmentsService.getEnrollment(idParam.parse(req.params.id));
  if (!enrollment) throw new HttpError(404, 'Enrollment not found');
  res.json({ enrollment });
}));

router.post('/:id/cancel', asyncHandler(async (req, res) => {
  const enrollment = await enrollmentsService.cancelEnrollment(idParam.parse(req.params.id), req.user.id);
  res.json({ enrollment });
}));

export default router;
