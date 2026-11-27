import test from 'node:test';
import assert from 'node:assert/strict';
import { computeDueState } from '../src/services/serviceBillingState.js';

test('due state: active when paid_until is far in future', () => {
  const r = computeDueState({ today: '2026-01-01', paidUntil: '2026-01-20', graceDays: 7, dueSoonDays: 7 });
  assert.equal(r.state, 'active');
});

test('due state: due_soon within 7 days', () => {
  const r = computeDueState({ today: '2026-01-01', paidUntil: '2026-01-08', graceDays: 7, dueSoonDays: 7 });
  assert.equal(r.state, 'due_soon');
});

test('due state: overdue past paid_until but within grace', () => {
  const r = computeDueState({ today: '2026-01-10', paidUntil: '2026-01-08', graceDays: 7, dueSoonDays: 7 });
  assert.equal(r.state, 'overdue');
});

test('due state: critical past grace period', () => {
  const r = computeDueState({ today: '2026-01-20', paidUntil: '2026-01-08', graceDays: 7, dueSoonDays: 7 });
  assert.equal(r.state, 'critical');
});