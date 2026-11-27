import { Router } from 'express';
import { z } from 'zod';
import asyncHandler from '../utils/asyncHandler.js';
import HttpError from '../utils/httpError.js';
import { requireAuth, requirePermission } from '../middleware/auth.js';
import * as payrollService from '../services/payroll.service.js';

const router = Router();
router.use(requireAuth);
router.use(requirePermission('payroll.manage'));

const idParam = z.coerce.number().int().positive();
const dateStr = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

const compensationSchema = z.object({
  userId: z.coerce.number().int().positive(),
  baseSalary: z.coerce.number().min(0).max(99_999_999),
  payFrequency: z.enum(['monthly', 'weekly', 'biweekly', 'daily', 'per_session']),
  effectiveDate: dateStr,
  endDate: dateStr.optional(),
  notes: z.string().max(2000).optional(),
});

const compensationUpdateSchema = compensationSchema.omit({ userId: true }).partial();

const salaryPaymentSchema = z.object({
  userId: z.coerce.number().int().positive(),
  compensationId: z.coerce.number().int().positive().optional(),
  periodStart: dateStr.optional(),
  periodEnd: dateStr.optional(),
  amount: z.coerce.number().positive().max(99_999_999),
  paymentDate: dateStr,
  method: z.enum(['cash', 'bank_transfer', 'esewa', 'khalti', 'fonepay', 'other']).default('cash'),
  referenceCode: z.string().max(120).optional(),
  notes: z.string().max(2000).optional(),
});

router.get('/compensation', asyncHandler(async (req, res) => {
  const q = z.object({
    userId: z.coerce.number().int().positive().optional(),
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(20),
  }).parse(req.query);
  res.json(await payrollService.listCompensation(q));
}));

router.post('/compensation', asyncHandler(async (req, res) => {
  const data = compensationSchema.parse(req.body);
  res.status(201).json({ compensation: await payrollService.createCompensation(data, req.user.id) });
}));

router.patch('/compensation/:id', asyncHandler(async (req, res) => {
  const compensation = await payrollService.updateCompensation(idParam.parse(req.params.id), compensationUpdateSchema.parse(req.body), req.user.id);
  if (!compensation) throw new HttpError(404, 'Compensation record not found');
  res.json({ compensation });
}));

router.get('/salary-payments', asyncHandler(async (req, res) => {
  const q = z.object({
    userId: z.coerce.number().int().positive().optional(),
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(20),
  }).parse(req.query);
  res.json(await payrollService.listSalaryPayments(q));
}));

router.post('/salary-payments', asyncHandler(async (req, res) => {
  const data = salaryPaymentSchema.parse(req.body);
  res.status(201).json({ payment: await payrollService.createSalaryPayment(data, req.user.id) });
}));

export default router;