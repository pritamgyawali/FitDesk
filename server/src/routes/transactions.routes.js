import { Router } from 'express';
import { z } from 'zod';
import asyncHandler from '../utils/asyncHandler.js';
import { requireAuth, requireRoles } from '../middleware/auth.js';
import * as transactionsService from '../services/transactions.service.js';

const router = Router();
router.use(requireAuth);
router.use(requireRoles('owner'));

router.get('/', asyncHandler(async (req, res) => {
  const q = z.object({
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(30),
  }).parse(req.query);
  res.json(await transactionsService.listTransactions(q));
}));

export default router;