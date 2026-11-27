import { Router } from 'express';
import { z } from 'zod';
import asyncHandler from '../utils/asyncHandler.js';
import HttpError from '../utils/httpError.js';
import { requireAuth, requireRoles } from '../middleware/auth.js';
import { actorFromReq } from '../utils/roleAuthority.js';
import * as usersService from '../services/users.service.js';

const router = Router();
router.use(requireAuth);
router.use(requireRoles('owner'));

const createUserSchema = z.object({
  name: z.string().min(2).max(120),
  email: z.string().email(),
  phone: z.string().max(20).optional(),
  role: z.enum(['owner', 'receptionist', 'trainer']),
  password: z.string().min(8).max(72),
});

const updateUserSchema = z.object({
  name: z.string().min(2).max(120).optional(),
  phone: z.string().max(20).optional(),
  role: z.enum(['owner', 'receptionist', 'trainer']).optional(),
  isActive: z.boolean().optional(),
  password: z.string().min(8).max(72).optional(),
});

const idParam = z.coerce.number().int().positive();

router.get('/', asyncHandler(async (_req, res) => {
  res.json({ users: await usersService.listUsers() });
}));

router.get('/:id', asyncHandler(async (req, res) => {
  const user = await usersService.getUser(idParam.parse(req.params.id));
  if (!user) throw new HttpError(404, 'User not found');
  res.json({ user });
}));

router.post('/', asyncHandler(async (req, res) => {
  const data = createUserSchema.parse(req.body);
  const user = await usersService.createUser(data, actorFromReq(req));
  res.status(201).json({ user });
}));

router.patch('/:id', asyncHandler(async (req, res) => {
  const user = await usersService.updateUser(idParam.parse(req.params.id), updateUserSchema.parse(req.body), actorFromReq(req));
  if (!user) throw new HttpError(404, 'User not found');
  res.json({ user });
}));

router.post('/:id/reactivate', asyncHandler(async (req, res) => {
  const user = await usersService.reactivateUser(idParam.parse(req.params.id), actorFromReq(req));
  if (!user) throw new HttpError(404, 'User not found');
  res.json({ user });
}));

router.delete('/:id', asyncHandler(async (req, res) => {
  const id = idParam.parse(req.params.id);
  if (id === req.user.id) throw new HttpError(409, 'You cannot deactivate your own account');
  const ok = await usersService.deactivateUser(id, actorFromReq(req));
  if (!ok) throw new HttpError(404, 'User not found or already inactive');
  res.json({ ok: true });
}));

export default router;
