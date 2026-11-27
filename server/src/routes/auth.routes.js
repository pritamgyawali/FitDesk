import { Router } from 'express';
import { z } from 'zod';
import asyncHandler from '../utils/asyncHandler.js';
import HttpError from '../utils/httpError.js';
import { COOKIE_OPTIONS, signToken, requireAuth } from '../middleware/auth.js';
import env from '../config/env.js';
import {
  findUserByEmail,
  getUserById,
  verifyPassword,
  recordLogin,
  changePassword,
} from '../services/auth.service.js';

const router = Router();

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

router.post(
  '/login',
  asyncHandler(async (req, res) => {
    const { email, password } = loginSchema.parse(req.body);
    const user = await findUserByEmail(email);

    if (!user || !(await verifyPassword(user, password))) {
      await recordLogin({ userId: user?.user_id, ip: req.ip, device: req.headers['user-agent'], success: false });
      throw new HttpError(401, 'Invalid email or password');
    }

    await recordLogin({ userId: user.user_id, ip: req.ip, device: req.headers['user-agent'], success: true });
    const token = signToken(user);
    res.cookie(env.COOKIE_NAME, token, COOKIE_OPTIONS);
    res.json({ user: await getUserById(user.user_id) });
  })
);

router.post('/logout', (_req, res) => {
  res.clearCookie(env.COOKIE_NAME, COOKIE_OPTIONS);
  res.json({ ok: true });
});

router.get(
  '/me',
  requireAuth,
  asyncHandler(async (req, res) => {
    const user = await getUserById(req.user.id);
    if (!user) throw new HttpError(401, 'Account no longer exists');
    res.json({ user });
  })
);

const changePasswordSchema = z.object({
  currentPassword: z.string().min(1),
  newPassword: z.string().min(8).max(72),
});

router.post(
  '/change-password',
  requireAuth,
  asyncHandler(async (req, res) => {
    const { currentPassword, newPassword } = changePasswordSchema.parse(req.body);
    if (currentPassword === newPassword) {
      throw new HttpError(422, 'New password must be different from current password');
    }
    const result = await changePassword(req.user.id, { currentPassword, newPassword });
    if (!result.ok && result.reason === 'invalid_current') {
      throw new HttpError(401, 'Current password is incorrect');
    }
    if (!result.ok) throw new HttpError(404, 'Account not found');
    const user = await getUserById(req.user.id);
    res.json({ user });
  })
);

export default router;
