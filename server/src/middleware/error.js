import crypto from 'node:crypto';
import { ZodError } from 'zod';
import HttpError from '../utils/httpError.js';
import logger from '../utils/logger.js';

export function notFound(_req, res) {
  res.status(404).json({ error: 'Not found' });
}

export function errorHandler(err, _req, res, _next) {
  if (err instanceof HttpError) {
    const body = { error: err.message, details: err.details };
    if (err.conflictMember) body.conflictMember = err.conflictMember;
    return res.status(err.status).json(body);
  }

  if (err instanceof ZodError) {
    return res.status(422).json({ error: 'Validation failed', details: err.flatten().fieldErrors });
  }

  if (err.code === '23505') {
    return res.status(409).json({ error: 'A record with these details already exists' });
  }

  const errorId = crypto.randomBytes(4).toString('hex');
  logger.error({ err, errorId }, 'Unhandled error');
  const status = err.status ?? 500;
  if (status >= 500) {
    const body = { error: 'Internal server error', errorId };
    if (process.env.NODE_ENV === 'development' || process.env.NODE_ENV === 'test') body.message = err.message;
    return res.status(status).json(body);
  }
  res.status(status).json({ error: err.message, errorId });
}
