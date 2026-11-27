import { Router } from 'express';
import { z } from 'zod';
import asyncHandler from '../utils/asyncHandler.js';
import HttpError from '../utils/httpError.js';
import { requireAuth, requirePermission } from '../middleware/auth.js';
import * as equipmentService from '../services/equipment.service.js';

const router = Router();
router.use(requireAuth);
router.use(requirePermission('equipment.manage'));

const idParam = z.coerce.number().int().positive();
const dateStr = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional();
const requiredDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

const createSchema = z.object({
  name: z.string().min(1).max(120),
  category: z.string().max(80).optional(),
  vendor: z.string().max(120).optional(),
  purchaseDate: dateStr,
  warrantyExpiry: dateStr,
  status: z.string().min(1).max(40).default('active'),
  location: z.string().max(120).optional(),
  nextServiceDue: dateStr,
});

const updateSchema = createSchema.partial();

const maintenanceSchema = z.object({
  equipmentId: z.coerce.number().int().positive(),
  maintenanceDate: requiredDate,
  type: z.string().min(1).max(60),
  details: z.string().max(2000).optional(),
  performedBy: z.string().max(120).optional(),
  cost: z.coerce.number().min(0).max(99_999_999).nullable().optional(),
  nextServiceDue: requiredDate.optional(),
});

router.get('/', asyncHandler(async (req, res) => {
  const q = z.object({
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(20),
  }).parse(req.query);
  res.json(await equipmentService.listEquipment(q));
}));

router.post('/', asyncHandler(async (req, res) => {
  res.status(201).json({ equipment: await equipmentService.createEquipment(createSchema.parse(req.body), req.user.id) });
}));

router.patch('/:id', asyncHandler(async (req, res) => {
  const equipment = await equipmentService.updateEquipment(idParam.parse(req.params.id), updateSchema.parse(req.body), req.user.id);
  if (!equipment) throw new HttpError(404, 'Equipment not found');
  res.json({ equipment });
}));

router.get('/maintenance/logs', asyncHandler(async (req, res) => {
  const q = z.object({
    equipmentId: z.coerce.number().int().positive().optional(),
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(20),
  }).parse(req.query);
  res.json(await equipmentService.listMaintenanceLogs(q));
}));

router.post('/maintenance/logs', asyncHandler(async (req, res) => {
  const log = await equipmentService.createMaintenanceLog(maintenanceSchema.parse(req.body), req.user.id);
  if (!log) throw new HttpError(404, 'Equipment not found');
  res.status(201).json({ log });
}));

export default router;