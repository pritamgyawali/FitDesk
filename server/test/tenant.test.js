import test from 'node:test';
import assert from 'node:assert/strict';
import { getTenant, runWithTenant } from '../src/db/tenant.js';

test('getTenant returns null outside tenant context', () => {
  assert.equal(getTenant(), null);
});

test('runWithTenant exposes tenant store within callback', async () => {
  const result = await runWithTenant({ gymId: 42 }, async () => {
    return getTenant();
  });
  assert.deepEqual(result, { gymId: 42 });
});

test('tenant context does not leak after runWithTenant', async () => {
  await runWithTenant({ gymId: 7 }, async () => {});
  assert.equal(getTenant(), null);
});

test('nested tenant contexts use inner value', async () => {
  await runWithTenant({ gymId: 1 }, async () => {
    assert.deepEqual(getTenant(), { gymId: 1 });
    await runWithTenant({ gymId: 2 }, async () => {
      assert.deepEqual(getTenant(), { gymId: 2 });
    });
    assert.deepEqual(getTenant(), { gymId: 1 });
  });
});