import { Router } from 'express';
import { z } from 'zod';
import asyncHandler from '../utils/asyncHandler.js';
import { requireAuth } from '../middleware/auth.js';
import { requireAction } from '../config/permissions.js';
import * as attendanceService from '../services/attendance.service.js';

const router = Router();
router.use(requireAuth);

const scanSchema = z.union([
  z.object({ cardUid: z.string().min(1).max(64) }),
  z.object({ memberId: z.coerce.number().int().positive() }),
]);

const listQuerySchema = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  memberId: z.coerce.number().int().positive().optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});

router.get(
  '/',
  asyncHandler(async (req, res) => {
    res.json(await attendanceService.listAttendance(listQuerySchema.parse(req.query)));
  })
);

router.post(
  '/scan',
  requireAction('attendance.manual'),
  asyncHandler(async (req, res) => {
    res.json(await attendanceService.scanMember(scanSchema.parse(req.body)));
  })
);

export default router;
