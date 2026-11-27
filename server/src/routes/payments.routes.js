import { Router } from 'express';
import { z } from 'zod';
import asyncHandler from '../utils/asyncHandler.js';
import HttpError from '../utils/httpError.js';
import { requireAuth } from '../middleware/auth.js';
import { requireAction } from '../config/permissions.js';
import * as paymentsService from '../services/payments.service.js';

const router = Router();
router.use(requireAuth);

const listQuerySchema = z.object({
  memberId: z.coerce.number().int().positive().optional(),
  method: z.preprocess((v) => (v === '' || v === undefined ? undefined : v), z.enum(['cash', 'esewa', 'khalti', 'fonepay']).optional()),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

const createSchema = z.object({
  memberId: z.coerce.number().int().positive(),
  amount: z.coerce.number().positive().max(99_999_999),
  method: z.enum(['cash', 'esewa', 'khalti', 'fonepay']).default('cash'),
  referenceCode: z.string().max(120).optional(),
});

const idParam = z.coerce.number().int().positive();
const voidSchema = z.object({ reason: z.string().max(500).optional() });
const refundSchema = z.object({
  amount: z.coerce.number().positive().max(99_999_999),
  reason: z.string().max(500).optional(),
});

router.get(
  '/',
  asyncHandler(async (req, res) => {
    res.json(await paymentsService.listPayments(listQuerySchema.parse(req.query)));
  })
);

router.post(
  '/',
  requireAction('payments.record'),
  asyncHandler(async (req, res) => {
    const data = createSchema.parse(req.body);
    res.status(201).json({ payment: await paymentsService.createPayment({ ...data, receivedBy: req.user.id }) });
  })
);

router.post(
  '/:id/void',
  requireAction('payments.void'),
  asyncHandler(async (req, res) => {
    const { reason } = voidSchema.parse(req.body ?? {});
    const payment = await paymentsService.voidPayment(idParam.parse(req.params.id), { actorId: req.user.id, reason });
    res.json({ payment });
  })
);

router.post(
  '/:id/refund',
  requireAction('payments.refund'),
  asyncHandler(async (req, res) => {
    const { amount, reason } = refundSchema.parse(req.body ?? {});
    const payment = await paymentsService.refundPayment(idParam.parse(req.params.id), { actorId: req.user.id, amount, reason });
    res.json({ payment });
  })
);

export default router;
