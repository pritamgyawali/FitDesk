import { Router } from 'express';
import { z } from 'zod';
import rateLimit, { ipKeyGenerator } from 'express-rate-limit';
import asyncHandler from '../utils/asyncHandler.js';
import { requireDevice } from '../middleware/deviceAuth.js';
import * as deviceScanService from '../services/deviceScan.service.js';
import * as enrollmentsService from '../services/enrollments.service.js';

const router = Router();

const deviceScanLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 60,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => (req.device?.id ? `device:${req.device.id}` : ipKeyGenerator(req)),
  handler: (_req, res) => {
    res.status(200).json({
      granted: false,
      code: 'RATE_LIMITED',
      name: '',
      days_left: null,
      message: 'TOO MANY SCANS',
      detail: 'Please wait and try again',
    });
  },
});

const scanSchema = z.object({
  credential_type: z.enum(['rfid', 'fingerprint']),
  credential: z.union([z.string(), z.number()]).transform((v) => String(v)).pipe(z.string().min(1).max(128)),
  event_id: z.string().min(1).max(120),
  scanned_at: z.string().optional(),
});

router.get(
  '/poll',
  requireDevice,
  asyncHandler(async (req, res) => {
    res.json(await enrollmentsService.getDevicePoll(req.device.id));
  })
);

router.post(
  '/scan',
  requireDevice,
  deviceScanLimiter,
  asyncHandler(async (req, res) => {
    // Never trust gym_id from body
    if (req.body && typeof req.body === 'object') delete req.body.gym_id;

    const data = scanSchema.parse(req.body);
    const response = await deviceScanService.scanDevice({
      deviceId: req.device.id,
      credentialType: data.credential_type,
      credential: data.credential,
      eventId: data.event_id,
    });
    res.status(200).json(response);
  })
);

router.post(
  '/enroll-result',
  requireDevice,
  asyncHandler(async (req, res) => {
    const data = z.object({
      session_id: z.coerce.number().int().positive(),
      status: z.enum(['ok', 'failed']),
      slot_id: z.coerce.number().int().min(0).optional(),
      matched_slot_id: z.coerce.number().int().min(0).nullable().optional(),
    }).parse(req.body);
    const result = await enrollmentsService.recordFingerprintResult({
      deviceId: req.device.id,
      sessionId: data.session_id,
      status: data.status,
      slotId: data.slot_id,
      matchedSlotId: data.matched_slot_id,
    });
    res.json(result);
  })
);

export default router;