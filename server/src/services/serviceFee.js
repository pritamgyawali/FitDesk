function roundToStep(value, step) {
  const s = Number(step);
  if (!Number.isFinite(s) || s <= 0) return round2(value);
  return round2(Math.round((Number(value) + Number.EPSILON) / s) * s);
}

function round2(n) {
  return Math.round((Number(n) + Number.EPSILON) * 100) / 100;
}

function money(n) {
  return round2(Number(n || 0));
}

export function calculateServiceFee({
  outlets = 1,
  devices = 0,
  dataBytes = 0,
  period = 'monthly',
  discountPercent = 0,
  customFee = null,
  pricing = {},
}) {
  const cfg = {
    baseFeePerOutlet: money(pricing.base_fee_per_outlet ?? pricing.baseFeePerOutlet ?? 0),
    includedDevicesPerOutlet: Math.max(0, Number(pricing.included_devices_per_outlet ?? pricing.includedDevicesPerOutlet ?? 0)),
    perExtraDeviceFee: money(pricing.per_extra_device_fee ?? pricing.perExtraDeviceFee ?? 0),
    includedGb: Math.max(0, Number(pricing.included_gb ?? pricing.includedGb ?? 0)),
    perExtraGbFee: money(pricing.per_extra_gb_fee ?? pricing.perExtraGbFee ?? 0),
    perExtraOutletFee: money(pricing.per_extra_outlet_fee ?? pricing.perExtraOutletFee ?? 0),
    periodDiscounts: pricing.period_discounts ?? pricing.periodDiscounts ?? { monthly: 0, quarterly: 0, yearly: 0 },
    taxPercent: Number(pricing.tax_percent ?? pricing.taxPercent ?? 0),
    minFee: money(pricing.min_fee ?? pricing.minFee ?? 0),
    roundingStep: Number(pricing.rounding_step ?? pricing.roundingStep ?? 0.01),
  };

  const safeOutlets = Math.max(1, Number(outlets || 1));
  const safeDevices = Math.max(0, Number(devices || 0));
  const safeBytes = Math.max(0, Number(dataBytes || 0));
  const gbUsed = safeBytes / (1024 ** 3);
  const includedDevicesTotal = cfg.includedDevicesPerOutlet * safeOutlets;
  const extraDevices = Math.max(0, safeDevices - includedDevicesTotal);
  const extraGb = Math.max(0, gbUsed - cfg.includedGb);
  const extraOutlets = Math.max(0, safeOutlets - 1);

  const basePerOutletTotal = money(cfg.baseFeePerOutlet * safeOutlets);
  const extraOutletsTotal = money(cfg.perExtraOutletFee * extraOutlets);
  const extraDevicesTotal = money(cfg.perExtraDeviceFee * extraDevices);
  const extraDataTotal = money(cfg.perExtraGbFee * extraGb);
  const computedSubtotal = money(basePerOutletTotal + extraOutletsTotal + extraDevicesTotal + extraDataTotal);

  const customFeeApplied = customFee !== null && customFee !== undefined && customFee !== '';
  const subtotalBeforeDiscounts = customFeeApplied ? money(customFee) : computedSubtotal;

  const periodDiscountPercent = Math.max(0, Number(cfg.periodDiscounts?.[period] ?? 0));
  const periodDiscountAmount = money(subtotalBeforeDiscounts * (periodDiscountPercent / 100));
  const afterPeriod = money(Math.max(0, subtotalBeforeDiscounts - periodDiscountAmount));

  const manualDiscountPercent = Math.max(0, Math.min(100, Number(discountPercent || 0)));
  const manualDiscountAmount = money(afterPeriod * (manualDiscountPercent / 100));
  const afterDiscounts = money(Math.max(0, afterPeriod - manualDiscountAmount));

  const taxAmount = money(afterDiscounts * (Math.max(0, Number(cfg.taxPercent || 0)) / 100));
  const beforeMinRounding = money(afterDiscounts + taxAmount);
  const minFeeApplied = beforeMinRounding < cfg.minFee;
  const afterMin = minFeeApplied ? money(cfg.minFee) : beforeMinRounding;
  const total = roundToStep(afterMin, cfg.roundingStep);
  const roundingAdjustment = money(total - afterMin);

  return {
    inputs: { outlets: safeOutlets, devices: safeDevices, dataBytes: safeBytes, gbUsed: round2(gbUsed), period, discountPercent: manualDiscountPercent, customFee: customFeeApplied ? money(customFee) : null },
    lineItems: [
      { key: 'base_per_outlet', label: 'Base fee per outlet', quantity: safeOutlets, unitPrice: cfg.baseFeePerOutlet, amount: basePerOutletTotal },
      { key: 'extra_outlets', label: 'Extra outlets', quantity: extraOutlets, unitPrice: cfg.perExtraOutletFee, amount: extraOutletsTotal },
      { key: 'extra_devices', label: 'Extra devices beyond included', quantity: extraDevices, unitPrice: cfg.perExtraDeviceFee, amount: extraDevicesTotal, meta: { includedDevicesTotal, includedDevicesPerOutlet: cfg.includedDevicesPerOutlet } },
      { key: 'extra_data', label: 'Extra data beyond included', quantity: round2(extraGb), unitPrice: cfg.perExtraGbFee, amount: extraDataTotal, meta: { includedGb: cfg.includedGb, gbUsed: round2(gbUsed) } },
      { key: 'period_discount', label: `Period discount (${period})`, quantity: periodDiscountPercent, unitPrice: null, amount: -periodDiscountAmount },
      { key: 'manual_discount', label: 'Manual discount', quantity: manualDiscountPercent, unitPrice: null, amount: -manualDiscountAmount },
      { key: 'tax', label: `Tax (${cfg.taxPercent}%)`, quantity: cfg.taxPercent, unitPrice: null, amount: taxAmount },
      { key: 'minimum_adjustment', label: 'Minimum fee adjustment', quantity: minFeeApplied ? 1 : 0, unitPrice: null, amount: minFeeApplied ? money(cfg.minFee - beforeMinRounding) : 0 },
      { key: 'rounding', label: 'Rounding adjustment', quantity: 1, unitPrice: null, amount: roundingAdjustment },
    ],
    computedSubtotal,
    subtotalBeforeDiscounts,
    customFeeApplied,
    periodDiscountPercent,
    periodDiscountAmount,
    manualDiscountPercent,
    manualDiscountAmount,
    afterDiscounts,
    taxPercent: cfg.taxPercent,
    taxAmount,
    beforeMinRounding,
    minFee: cfg.minFee,
    minFeeApplied,
    roundingStep: cfg.roundingStep,
    roundingAdjustment,
    total,
  };
}