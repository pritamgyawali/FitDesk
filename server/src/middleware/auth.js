import jwt from 'jsonwebtoken';
import env from '../config/env.js';
import { pool, withTenant } from '../db/pool.js';
import asyncHandler from '../utils/asyncHandler.js';
import HttpError from '../utils/httpError.js';

export const COOKIE_OPTIONS = {
  httpOnly: true,
  sameSite: 'lax',
  secure: env.NODE_ENV === 'production',
  path: '/',
  maxAge: 8 * 60 * 60 * 1000,
};

export const signToken = (user) =>
  jwt.sign(
    { sub: user.user_id, role: user.role_name, gym_id: user.gym_id, tv: user.token_version ?? 0 },
    env.JWT_SECRET,
    { expiresIn: env.JWT_EXPIRES_IN }
  );

export const requireAuth = asyncHandler(async (req, res, next) => {
  const token = req.cookies?.[env.COOKIE_NAME];
  if (!token) throw new HttpError(401, 'Not authenticated');
  let payload;
  try {
    payload = jwt.verify(token, env.JWT_SECRET);
  } catch {
    res.clearCookie(env.COOKIE_NAME, COOKIE_OPTIONS);
    throw new HttpError(401, 'Invalid or expired session');
  }

  if (payload.typ === 'admin') {
    throw new HttpError(403, 'Admin token cannot be used on this endpoint');
  }

  const { rows } = await pool.query(
    `SELECT u.user_id, u.gym_id, u.is_active, u.must_change_password, u.token_version, r.role_name, u.role_id
     FROM users u
     JOIN user_roles r ON r.role_id = u.role_id
     JOIN gyms g ON g.gym_id = u.gym_id AND g.is_active = true
     WHERE u.user_id = $1`,
    [payload.sub]
  );
  const dbUser = rows[0];
  if (!dbUser || !dbUser.is_active) {
    res.clearCookie(env.COOKIE_NAME, COOKIE_OPTIONS);
    throw new HttpError(401, 'Account is inactive or no longer exists');
  }
  const tokenVersion = Number(payload.tv ?? 0);
  if (tokenVersion !== Number(dbUser.token_version ?? 0)) {
    res.clearCookie(env.COOKIE_NAME, COOKIE_OPTIONS);
    throw new HttpError(401, 'Session is no longer valid');
  }

  const permRes = await pool.query(
    `SELECT p.code
     FROM role_permissions rp
     JOIN permissions p ON p.permission_id = rp.permission_id
     WHERE rp.role_id = $1`,
    [dbUser.role_id]
  );

  req.user = {
    id: dbUser.user_id,
    gymId: dbUser.gym_id,
    role: dbUser.role_name,
    permissions: permRes.rows.map((r) => r.code),
    mustChangePassword: Boolean(dbUser.must_change_password),
  };

  if (req.user.mustChangePassword) {
    const allowed = new Set([
      '/api/auth/me',
      '/api/auth/logout',
      '/api/auth/change-password',
    ]);
    const requestPath = `${req.baseUrl || ''}${req.path || ''}`;
    if (!allowed.has(requestPath)) {
      throw new HttpError(403, 'Password change required before continuing', {
        code: 'PASSWORD_CHANGE_REQUIRED',
      });
    }
  }

  return withTenant(dbUser.gym_id, () => next());
});

export const requireRoles = (...roles) => (req, _res, next) => {
  if (!req.user || !roles.includes(req.user.role)) {
    return next(new HttpError(403, 'You do not have permission to perform this action'));
  }
  next();
};

export const requirePermission = (...codes) => (req, _res, next) => {
  const perms = req.user?.permissions ?? [];
  const ok = codes.some((code) => perms.includes(code));
  if (!ok) {
    return next(new HttpError(403, 'You do not have permission to perform this action'));
  }
  next();
};