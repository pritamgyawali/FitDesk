import { Router } from 'express';
import { z } from 'zod';
import rateLimit, { ipKeyGenerator } from 'express-rate-limit';
import asyncHandler from '../utils/asyncHandler.js';
import HttpError from '../utils/httpError.js';
import env from '../config/env.js';
import bcrypt from 'bcryptjs';
import { ADMIN_COOKIE_OPTIONS, STEP_UP_COOKIE, STEP_UP_COOKIE_OPTIONS, requireAdmin, signAdminToken, signStepUpToken } from '../middleware/adminAuth.js';
import { verifyTotp } from '../utils/totp.js';
import { pool } from '../db/pool.js';
import {
  findAdminByEmail, getAdminById, verifyPassword, changeAdminPassword, setup2fa, enable2fa,
} from '../services/adminAuth.service.js';

const router = Router();

const adminLoginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => ipKeyGenerator(req),
});

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
  totp: z.string().optional(),
});

router.post('/login', adminLoginLimiter, asyncHandler(async (req, res) => {
  const { email, password, totp } = loginSchema.parse(req.body);
  const admin = await findAdminByEmail(email);
  if (!admin || !admin.is_active || !(await verifyPassword(admin, password))) {
    throw new HttpError(401, 'Invalid email or password');
  }
  if (admin.twofa_enabled) {
    if (!totp || !verifyTotp(admin.twofa_secret, totp)) {
      throw new HttpError(401, 'Invalid or missing two-factor code');
    }
  }
  const token = signAdminToken(admin);
  res.cookie(env.ADMIN_COOKIE_NAME, token, ADMIN_COOKIE_OPTIONS);
  res.json({ admin: await getAdminById(admin.admin_id) });
}));

router.post('/logout', (_req, res) => {
  res.clearCookie(env.ADMIN_COOKIE_NAME, ADMIN_COOKIE_OPTIONS);
  res.clearCookie(STEP_UP_COOKIE, STEP_UP_COOKIE_OPTIONS);
  res.json({ ok: true });
});

router.get('/me', requireAdmin, asyncHandler(async (req, res) => {
  const admin = await getAdminById(req.admin.id);
  if (!admin) throw new HttpError(401, 'Account no longer exists');
  res.json({ admin });
}));

const changePasswordSchema = z.object({
  currentPassword: z.string().min(1),
  newPassword: z.string().min(8).max(72),
});

router.post('/change-password', requireAdmin, asyncHandler(async (req, res) => {
  const { currentPassword, newPassword } = changePasswordSchema.parse(req.body);
  if (currentPassword === newPassword) throw new HttpError(422, 'New password must be different from current password');
  const result = await changeAdminPassword(req.admin.id, { currentPassword, newPassword });
  if (!result.ok && result.reason === 'invalid_current') throw new HttpError(401, 'Current password is incorrect');
  if (!result.ok) throw new HttpError(404, 'Account not found');
  const admin = await getAdminById(req.admin.id);
  const { rows } = await pool.query('SELECT token_version FROM admins WHERE admin_id = $1', [req.admin.id]);
  const token = signAdminToken({ admin_id: req.admin.id, token_version: rows[0]?.token_version ?? 0 });
  res.cookie(env.ADMIN_COOKIE_NAME, token, ADMIN_COOKIE_OPTIONS);
  res.json({ admin });
}));

router.post('/2fa/setup', requireAdmin, asyncHandler(async (req, res) => {
  const out = await setup2fa(req.admin.id);
  if (!out) throw new HttpError(404, 'Account not found');
  res.json(out);
}));

router.post('/2fa/enable', requireAdmin, asyncHandler(async (req, res) => {
  const { token } = z.object({ token: z.string().min(6).max(8) }).parse(req.body);
  const result = await enable2fa(req.admin.id, token);
  if (!result.ok && result.reason === 'no_secret') throw new HttpError(422, '2FA setup not started');
  if (!result.ok) throw new HttpError(401, 'Invalid two-factor code');
  res.json({ ok: true, admin: await getAdminById(req.admin.id) });
}));

router.post('/step-up', requireAdmin, asyncHandler(async (req, res) => {
  const { password, totp } = z.object({ password: z.string().optional(), totp: z.string().optional() }).parse(req.body);
  if (!password && !totp) throw new HttpError(422, 'Password or TOTP is required');
  const { rows } = await pool.query('SELECT password_hash, twofa_secret, twofa_enabled FROM admins WHERE admin_id=$1 AND is_active=true', [req.admin.id]);
  const admin = rows[0];
  if (!admin) throw new HttpError(404, 'Admin not found');
  let ok = false;
  if (password) ok = await bcrypt.compare(password, admin.password_hash);
  if (!ok && totp && admin.twofa_enabled && admin.twofa_secret) ok = verifyTotp(admin.twofa_secret, totp);
  if (!ok) throw new HttpError(401, 'Step-up authentication failed');
  const token = signStepUpToken(req.admin.id);
  res.cookie(STEP_UP_COOKIE, token, STEP_UP_COOKIE_OPTIONS);
  res.json({ ok: true });
}));

export default router;