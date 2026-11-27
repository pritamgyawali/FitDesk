import test from 'node:test';
import assert from 'node:assert/strict';
import { calculateServiceFee } from '../src/services/serviceFee.js';

const pricing = {
  base_fee_per_outlet: 1000,
  included_devices_per_outlet: 2,
  per_extra_device_fee: 100,
  included_gb: 5,
  per_extra_gb_fee: 50,
  per_extra_outlet_fee: 500,
  period_discounts: { monthly: 0, quarterly: 5, yearly: 10 },
  tax_percent: 13,
  min_fee: 0,
  rounding_step: 0.01,
};

test('calculateServiceFee computes base, extra outlets, extra devices, extra data', () => {
  const r = calculateServiceFee({
    outlets: 2,
    devices: 6, // included 4, extra 2
    dataBytes: 8 * 1024 ** 3, // 8GB, extra 3GB
    period: 'monthly',
    discountPercent: 0,
    pricing,
  });
  assert.equal(r.lineItems.find((l) => l.key === 'base_per_outlet').amount, 2000);
  assert.equal(r.lineItems.find((l) => l.key === 'extra_outlets').amount, 500);
  assert.equal(r.lineItems.find((l) => l.key === 'extra_devices').amount, 200);
  assert.equal(r.lineItems.find((l) => l.key === 'extra_data').amount, 150);
  assert.equal(r.computedSubtotal, 2850);
  assert.equal(r.taxAmount, 370.5);
  assert.equal(r.total, 3220.5);
});

test('period discount is applied', () => {
  const r = calculateServiceFee({ outlets: 1, devices: 0, dataBytes: 0, period: 'quarterly', pricing: { ...pricing, tax_percent: 0 } });
  // base 1000, quarterly 5% => 950
  assert.equal(r.periodDiscountAmount, 50);
  assert.equal(r.total, 950);
});

test('custom fee replaces computed subtotal but breakdown still shown', () => {
  const r = calculateServiceFee({ outlets: 2, devices: 6, dataBytes: 8 * 1024 ** 3, period: 'monthly', customFee: 500, pricing: { ...pricing, tax_percent: 0 } });
  assert.equal(r.customFeeApplied, true);
  assert.equal(r.computedSubtotal, 2850);
  assert.equal(r.subtotalBeforeDiscounts, 500);
  assert.equal(r.total, 500);
  assert.ok(r.lineItems.some((l) => l.key === 'base_per_outlet'));
});

test('minimum fee and rounding are applied', () => {
  const r = calculateServiceFee({ outlets: 1, devices: 0, dataBytes: 0, period: 'monthly', pricing: { ...pricing, base_fee_per_outlet: 10, tax_percent: 0, min_fee: 99, rounding_step: 5 } });
  assert.equal(r.minFeeApplied, true);
  assert.equal(r.total, 100); // 99 rounded up to step 5
  assert.equal(r.roundingAdjustment, 1);
});