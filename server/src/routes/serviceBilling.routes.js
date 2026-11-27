import { Router } from 'express';
import { z } from 'zod';
import asyncHandler from '../utils/asyncHandler.js';
import HttpError from '../utils/httpError.js';
import { requireAdmin, requireStepUp } from '../middleware/adminAuth.js';
import * as billing from '../services/serviceBilling.service.js';

const router = Router();
router.use(requireAdmin);

function platformOnly(req, _res, next) {
  if (req.admin?.adminType !== 'platform') return next(new HttpError(403, 'Platform admin required'));
  next();
}

router.get('/config', platformOnly, asyncHandler(async (_req, res) => {
  res.json({ config: await billing.getServiceConfig() });
}));

router.get('/accounts', platformOnly, asyncHandler(async (req, res) => {
  const q = z.object({ filter: z.string().optional(), search: z.string().max(120).optional() }).strict().parse(req.query);
  res.json(await billing.listBillingAccounts(req.admin.id, q));
}));

router.get('/accounts/:id', platformOnly, asyncHandler(async (req, res) => {
  const id = z.coerce.number().int().positive().parse(req.params.id);
  res.json(await billing.getAccountDetail(req.admin.id, id));
}));

router.get('/accounts/:id/quote', platformOnly, asyncHandler(async (req, res) => {
  const id = z.coerce.number().int().positive().parse(req.params.id);
  const q = z.object({
    outlets: z.coerce.number().int().min(1).optional(),
    devices: z.coerce.number().int().min(0).optional(),
    dataBytes: z.coerce.number().int().min(0).optional(),
    period: z.enum(['monthly','quarterly','yearly']).optional(),
    discountPercent: z.coerce.number().min(0).max(100).optional(),
    customFee: z.coerce.number().min(0).optional(),
  }).strict().parse(req.query);
  res.json(await billing.getQuote(req.admin.id, id, q));
}));

router.post('/accounts/:id/invoices/from-quote', platformOnly, asyncHandler(async (req, res) => {
  const id = z.coerce.number().int().positive().parse(req.params.id);
  const body = z.object({
    periodStart: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    periodEnd: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    period: z.enum(['monthly','quarterly','yearly']).default('monthly'),
    notes: z.string().max(500).optional(),
    overrides: z.object({
      outlets: z.coerce.number().int().min(1).optional(),
      devices: z.coerce.number().int().min(0).optional(),
      dataBytes: z.coerce.number().int().min(0).optional(),
      discountPercent: z.coerce.number().min(0).max(100).optional(),
      customFee: z.coerce.number().min(0).optional(),
    }).optional(),
  }).parse(req.body);
  res.status(201).json(await billing.createInvoiceFromQuote(req.admin.id, { accountId: id, ...body }));
}));

router.post('/accounts/:id/snooze', platformOnly, requireStepUp, asyncHandler(async (req, res) => {
  const id = z.coerce.number().int().positive().parse(req.params.id);
  const body = z.object({ until: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), reason: z.string().min(3).max(500) }).parse(req.body);
  res.json({ subscription: await billing.snoozeBillingFlag(req.admin.id, { accountId: id, ...body }, req.ip) });
}));

router.post('/accounts/:id/clear-snooze', platformOnly, requireStepUp, asyncHandler(async (req, res) => {
  const id = z.coerce.number().int().positive().parse(req.params.id);
  res.json({ subscription: await billing.clearBillingSnooze(req.admin.id, id, req.ip) });
}));

router.post('/accounts/:id/subscription', platformOnly, requireStepUp, asyncHandler(async (req, res) => {
  const id = z.coerce.number().int().positive().parse(req.params.id);
  const body = z.object({
    billingPeriod: z.enum(['monthly','quarterly','yearly']).optional(),
    graceDays: z.coerce.number().int().min(0).max(365).optional(),
    discountPercent: z.coerce.number().min(0).max(100).optional(),
    customFee: z.coerce.number().min(0).nullable().optional(),
    customFeeReason: z.string().max(500).nullable().optional(),
    trialUntil: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  }).parse(req.body);
  res.json({ subscription: await billing.updateSubscription(req.admin.id, id, body) });
}));

router.post('/accounts/:id/snapshot', platformOnly, asyncHandler(async (req, res) => {
  const id = z.coerce.number().int().positive().parse(req.params.id);
  res.status(201).json(await billing.createUsageSnapshot(id));
}));

router.post('/invoices/generate-upcoming', platformOnly, asyncHandler(async (req, res) => {
  const body = z.object({ days: z.coerce.number().int().min(1).max(90).default(14), dryRun: z.boolean().optional() }).parse(req.body ?? {});
  res.json({ invoices: await billing.generateUpcomingInvoices(req.admin.id, body) });
}));

router.get('/invoices/:id', platformOnly, asyncHandler(async (req, res) => {
  const id = z.coerce.number().int().positive().parse(req.params.id);
  res.json(await billing.getServiceInvoice(req.admin.id, id));
}));

router.post('/invoices/:id/issue', platformOnly, asyncHandler(async (req, res) => {
  const id = z.coerce.number().int().positive().parse(req.params.id);
  res.json({ invoice: await billing.issueInvoice(req.admin.id, id) });
}));

router.post('/invoices/:id/void', platformOnly, requireStepUp, asyncHandler(async (req, res) => {
  const id = z.coerce.number().int().positive().parse(req.params.id);
  const body = z.object({ reason: z.string().min(3).max(500) }).parse(req.body);
  res.json({ invoice: await billing.voidServiceInvoice(req.admin.id, id, body.reason) });
}));

router.post('/payments', platformOnly, requireStepUp, asyncHandler(async (req, res) => {
  const body = z.object({
    accountId: z.coerce.number().int().positive(),
    invoiceId: z.coerce.number().int().positive().nullable().optional(),
    amount: z.coerce.number().positive(),
    method: z.enum(['cash','bank_transfer','cheque','esewa','khalti','other']),
    provider: z.string().max(30).nullable().optional(),
    providerTxnId: z.string().max(120).nullable().optional(),
    referenceCode: z.string().max(120).nullable().optional(),
    paidOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    notes: z.string().max(500).nullable().optional(),
  }).parse(req.body);
  const result = await billing.recordServicePayment({ ...body, recordedByAdminId: req.admin.id, status: 'completed' });
  res.status(result.idempotent ? 200 : 201).json(result);
}));

router.post('/payments/:id/void', platformOnly, requireStepUp, asyncHandler(async (req, res) => {
  const id = z.coerce.number().int().positive().parse(req.params.id);
  const body = z.object({ reason: z.string().min(3).max(500) }).parse(req.body);
  res.json({ payment: await billing.voidServicePayment(req.admin.id, id, body.reason) });
}));

router.get('/pricing', platformOnly, asyncHandler(async (req, res) => {
  res.json({ configs: await billing.listPricingConfigs(req.admin.id) });
}));

router.post('/pricing', platformOnly, requireStepUp, asyncHandler(async (req, res) => {
  const body = z.object({
    effectiveFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    baseFeePerOutlet: z.coerce.number().min(0),
    includedDevicesPerOutlet: z.coerce.number().int().min(0),
    perExtraDeviceFee: z.coerce.number().min(0),
    includedGb: z.coerce.number().min(0),
    perExtraGbFee: z.coerce.number().min(0),
    perExtraOutletFee: z.coerce.number().min(0),
    periodDiscounts: z.object({ monthly: z.coerce.number().min(0).max(100), quarterly: z.coerce.number().min(0).max(100), yearly: z.coerce.number().min(0).max(100) }),
    taxPercent: z.coerce.number().min(0).max(100),
    minFee: z.coerce.number().min(0),
    roundingStep: z.coerce.number().positive().default(0.01),
    notes: z.string().max(1000).optional(),
  }).parse(req.body);
  res.status(201).json({ config: await billing.createPricingConfig(req.admin.id, body) });
}));

export default router;