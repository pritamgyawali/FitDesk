import jwt from 'jsonwebtoken';
import env from '../config/env.js';
import { pool, withTenant } from '../db/pool.js';
import asyncHandler from '../utils/asyncHandler.js';
import HttpError from '../utils/httpError.js';
export const ADMIN_COOKIE_OPTIONS = {
  httpOnly: true,
  sameSite: 'strict',
  secure: env.NODE_ENV === 'production',
  path: '/api/admin',
  maxAge: 30 * 60 * 1000,
};

export const STEP_UP_COOKIE = 'gf_admin_stepup';
export const STEP_UP_COOKIE_OPTIONS = {
  httpOnly: true,
  sameSite: 'strict',
  secure: env.NODE_ENV === 'production',
  path: '/api/admin',
  maxAge: 5 * 60 * 1000,
};

export const signAdminToken = (admin) =>
  jwt.sign(
    { sub: admin.admin_id, typ: 'admin', tv: admin.token_version ?? 0 },
    env.JWT_SECRET,
    { expiresIn: process.env.ADMIN_JWT_EXPIRES_IN ?? '30m' }
  );

export const signStepUpToken = (adminId) =>
  jwt.sign({ sub: adminId, typ: 'admin_stepup' }, env.JWT_SECRET, { expiresIn: '5m' });

export const requireStepUp = (req, _res, next) => {
  const token = req.cookies?.[STEP_UP_COOKIE];
  if (!token) return next(new HttpError(403, 'Step-up authentication required'));
  try {
    const payload = jwt.verify(token, env.JWT_SECRET);
    if (payload.typ !== 'admin_stepup' || Number(payload.sub) !== Number(req.admin?.id)) {
      return next(new HttpError(403, 'Step-up authentication required'));
    }
    return next();
  } catch {
    return next(new HttpError(403, 'Step-up authentication required'));
  }
};

export const requireAdmin = asyncHandler(async (req, res, next) => {
  const token = req.cookies?.[env.ADMIN_COOKIE_NAME];
  if (!token) throw new HttpError(401, 'Not authenticated');
  let payload;
  try {
    payload = jwt.verify(token, env.JWT_SECRET);
  } catch {
    res.clearCookie(env.ADMIN_COOKIE_NAME, ADMIN_COOKIE_OPTIONS);
    throw new HttpError(401, 'Invalid or expired session');
  }
  if (payload.typ !== 'admin') throw new HttpError(403, 'Admin access required');

  const { rows } = await pool.query('SELECT * FROM public.admin_get_by_id($1)', [payload.sub]);
  const admin = rows[0];
  if (!admin || !admin.is_active) {
    res.clearCookie(env.ADMIN_COOKIE_NAME, ADMIN_COOKIE_OPTIONS);
    throw new HttpError(401, 'Account is inactive or no longer exists');
  }
  if (Number(payload.tv ?? 0) !== Number(admin.token_version ?? 0)) {
    res.clearCookie(env.ADMIN_COOKIE_NAME, ADMIN_COOKIE_OPTIONS);
    throw new HttpError(401, 'Session is no longer valid');
  }

  req.admin = {
    id: admin.admin_id,
    name: admin.name,
    email: admin.email,
    adminType: admin.admin_type,
    franchiseId: admin.franchise_id ?? null,
    isActive: admin.is_active,
    mustChangePassword: Boolean(admin.must_change_password),
    twofaEnabled: Boolean(admin.twofa_enabled),
  };

  const requestPath = `${req.baseUrl || ''}${req.path || ''}`;
  const allowedWithout2fa = new Set([
    '/api/admin/auth/me',
    '/api/admin/auth/logout',
    '/api/admin/auth/change-password',
    '/api/admin/auth/2fa/setup',
    '/api/admin/auth/2fa/enable',
  ]);
  if (!req.admin.twofaEnabled && !allowedWithout2fa.has(requestPath)) {
    throw new HttpError(403, 'Two-factor authentication setup required', { code: 'ADMIN_2FA_REQUIRED' });
  }
  if (req.admin.mustChangePassword) {
    const allowed = new Set([
      '/api/admin/auth/me',
      '/api/admin/auth/logout',
      '/api/admin/auth/change-password',
      '/api/admin/auth/2fa/setup',
      '/api/admin/auth/2fa/enable',
    ]);
    if (!allowed.has(requestPath)) {
      throw new HttpError(403, 'Password change required before continuing', { code: 'PASSWORD_CHANGE_REQUIRED' });
    }
  }

  next();
});

export const requireAdminGym = asyncHandler(async (req, _res, next) => {
  if (!req.admin) throw new HttpError(401, 'Not authenticated');
  const raw = req.header('x-gym-id');
  const gymId = Number(raw);
  if (!raw || !Number.isInteger(gymId) || gymId <= 0) {
    throw new HttpError(403, 'Valid X-Gym-Id header is required');
  }

  const { rows } = await pool.query('SELECT public.resolve_gym_access($1, $2) AS ok', [req.admin.id, gymId]);
  if (!rows[0]?.ok) throw new HttpError(403, 'You do not have access to this gym');

  req.adminGymId = gymId;
  return withTenant(gymId, () => next());
});