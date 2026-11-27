import { Router } from 'express';
import { z } from 'zod';
import asyncHandler from '../utils/asyncHandler.js';
import HttpError from '../utils/httpError.js';
import { requireAuth, requireRoles } from '../middleware/auth.js';
import * as membersService from '../services/members.service.js';

const router = Router();
router.use(requireAuth);

const rfidSchema = z.object({
  uid: z.string().min(1).max(64),
  on_conflict: z.enum(['transfer', 'swap']).optional(),
});

const fingerprintSchema = z.object({
  device_id: z.coerce.number().int().positive(),
  slot_id: z.coerce.number().int().min(0),
  confirmed_flag: z.boolean().optional(),
});

const memberSchema = z.object({
  fullName: z.string().min(2).max(120),
  email: z.string().email(),
  phone: z.string().max(20).optional(),
  gender: z.enum(['male', 'female', 'other']).optional(),
  dob: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  emergencyContact: z.string().max(120).optional(),
  rfidCardUid: z.string().max(64).optional(),
  rfid: rfidSchema.optional(),
  fingerprint: fingerprintSchema.optional(),
});

const memberUpdateSchema = memberSchema.partial().extend({
  isActive: z.boolean().optional(),
  phone: z.string().max(20).nullable().optional(),
  dob: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  emergencyContact: z.string().max(120).nullable().optional(),
  rfidCardUid: z.string().max(64).nullable().optional(),
});

const listQuerySchema = z.object({
  search: z.string().optional(),
  status: z.preprocess((v) => (v === '' || v === undefined ? undefined : v), z.enum(['active', 'inactive']).optional()),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

const idParam = z.coerce.number().int().positive();

router.get(
  '/',
  asyncHandler(async (req, res) => {
    res.json(await membersService.listMembers(listQuerySchema.parse(req.query)));
  })
);

router.post(
  '/',
  requireRoles('owner', 'receptionist'),
  asyncHandler(async (req, res) => {
    const data = memberSchema.parse(req.body);
    res.status(201).json({ member: await membersService.createMember(data, req.user.id) });
  })
);

router.get(
  '/:id',
  asyncHandler(async (req, res) => {
    const member = await membersService.getMember(idParam.parse(req.params.id));
    if (!member) throw new HttpError(404, 'Member not found');
    res.json({ member });
  })
);

router.patch(
  '/:id',
  requireRoles('owner', 'receptionist'),
  asyncHandler(async (req, res) => {
    const member = await membersService.updateMember(idParam.parse(req.params.id), memberUpdateSchema.parse(req.body), req.user.id);
    if (!member) throw new HttpError(404, 'Member not found');
    res.json({ member });
  })
);

router.post(
  '/:id/reactivate',
  requireRoles('owner', 'receptionist'),
  asyncHandler(async (req, res) => {
    const member = await membersService.reactivateMember(idParam.parse(req.params.id), req.user.id);
    if (!member) throw new HttpError(404, 'Member not found');
    res.json({ member });
  })
);

router.delete(
  '/:id',
  requireRoles('owner', 'receptionist'),
  asyncHandler(async (req, res) => {
    const ok = await membersService.archiveMember(idParam.parse(req.params.id), req.user.id);
    if (!ok) throw new HttpError(404, 'Member not found or already inactive');
    res.json({ ok: true });
  })
);

router.get(
  '/:id/fingerprints',
  asyncHandler(async (req, res) => {
    const memberId = idParam.parse(req.params.id);
    const member = await membersService.getMember(memberId);
    if (!member) throw new HttpError(404, 'Member not found');
    res.json({ fingerprints: await membersService.listMemberFingerprints(memberId) });
  })
);

router.post(
  '/:id/fingerprints',
  requireRoles('owner', 'receptionist'),
  asyncHandler(async (req, res) => {
    const memberId = idParam.parse(req.params.id);
    const data = z.object({ deviceId: z.coerce.number().int().positive(), slotId: z.coerce.number().int().min(0) }).parse(req.body);
    const fingerprint = await membersService.addMemberFingerprint(memberId, data, req.user.id);
    if (!fingerprint) throw new HttpError(404, 'Member not found');
    res.status(201).json({ fingerprint });
  })
);

export default router;
