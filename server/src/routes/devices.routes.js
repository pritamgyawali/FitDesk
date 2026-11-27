import { Router } from 'express';
import { z } from 'zod';
import asyncHandler from '../utils/asyncHandler.js';
import HttpError from '../utils/httpError.js';
import { requireAuth, requireRoles } from '../middleware/auth.js';
import * as devicesService from '../services/devices.service.js';

const router = Router();
router.use(requireAuth);

const idParam = z.coerce.number().int().positive();

router.get('/', requireRoles('owner', 'receptionist'), asyncHandler(async (_req, res) => {
  res.json({ devices: await devicesService.listDevices() });
}));

export default router;