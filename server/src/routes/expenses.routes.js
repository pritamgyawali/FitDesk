import { Router } from 'express';
import { z } from 'zod';
import asyncHandler from '../utils/asyncHandler.js';
import HttpError from '../utils/httpError.js';
import { requireAuth, requirePermission } from '../middleware/auth.js';
import * as expensesService from '../services/expenses.service.js';

const router = Router();
router.use(requireAuth);
router.use(requirePermission('expenses.manage'));

const idParam = z.coerce.number().int().positive();
const dateStr = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

const createSchema = z.object({
  category: z.string().min(1).max(60),
  amount: z.coerce.number().positive().max(99_999_999),
  expenseDate: dateStr,
  vendor: z.string().max(120).optional(),
  notes: z.string().max(2000).optional(),
  referenceCode: z.string().max(120).optional(),
});

const updateSchema = createSchema.partial();

router.get('/', asyncHandler(async (req, res) => {
  const q = z.object({
    category: z.string().optional(),
    from: dateStr.optional(),
    to: dateStr.optional(),
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(20),
  }).parse(req.query);
  res.json(await expensesService.listExpenses(q));
}));

router.post('/', asyncHandler(async (req, res) => {
  const data = createSchema.parse(req.body);
  res.status(201).json({ expense: await expensesService.createExpense(data, req.user.id) });
}));

router.patch('/:id', asyncHandler(async (req, res) => {
  const expense = await expensesService.updateExpense(idParam.parse(req.params.id), updateSchema.parse(req.body), req.user.id);
  if (!expense) throw new HttpError(404, 'Expense not found');
  res.json({ expense });
}));

router.delete('/:id', asyncHandler(async (req, res) => {
  const ok = await expensesService.deleteExpense(idParam.parse(req.params.id), req.user.id);
  if (!ok) throw new HttpError(404, 'Expense not found');
  res.json({ ok: true });
}));

export default router;