import dns from 'node:dns';
import pg from 'pg';
import env from '../config/env.js';
import { getTenant, runWithTenant } from './tenant.js';

// Prefer IPv4 to avoid ENETUNREACH on networks without IPv6 (common on school/public Wi-Fi).
dns.setDefaultResultOrder('ipv4first');

const rawPool = new pg.Pool({
  connectionString: env.DATABASE_URL,
  ssl: /supabase\.(co|com)/.test(env.DATABASE_URL ?? '')
    ? { rejectUnauthorized: false }
    : undefined,
  max: 10,
  idleTimeoutMillis: 30_000,
});

const rawQuery = rawPool.query.bind(rawPool);

async function queryWithTenant(text, params, tenant) {
  const client = await rawPool.connect();
  try {
    await client.query('BEGIN');
    await client.query('SET LOCAL ROLE gym_app');
    await client.query("SELECT set_config('app.current_gym_id', $1, true)", [String(tenant.gymId)]);
    const result = await client.query(text, params);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    try { await client.query('ROLLBACK'); } catch {}
    throw err;
  } finally {
    client.release();
  }
}

function tenantAwareQuery(text, params) {
  const tenant = getTenant();
  if (tenant?.gymId) return queryWithTenant(text, params, tenant);
  return rawQuery(text, params);
}

rawPool.query = tenantAwareQuery;

export const pool = rawPool;
export const query = tenantAwareQuery;
export const ownerQuery = rawQuery;
export const ownerPool = rawPool;

export async function withTransaction(fn) {
  const tenant = getTenant();
  const client = await rawPool.connect();
  try {
    await client.query('BEGIN');
    if (tenant?.gymId) {
      await client.query('SET LOCAL ROLE gym_app');
      await client.query("SELECT set_config('app.current_gym_id', $1, true)", [String(tenant.gymId)]);
    }
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    try { await client.query('ROLLBACK'); } catch {}
    throw err;
  } finally {
    client.release();
  }
}

export async function withTenant(gymId, fn) {
  return runWithTenant({ gymId }, fn);
}

export { getTenant };