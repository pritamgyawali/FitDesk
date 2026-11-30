export const BUSINESS_TZ = 'Asia/Kathmandu';
export const DEFAULT_DUE_SOON_DAYS = 7;

export function computeDueState({ today, paidUntil, graceDays, dueSoonDays }) {
  const t = new Date(`${today}T00:00:00Z`);
  const p = new Date(`${paidUntil}T00:00:00Z`);
  const daysLeft = Math.round((p - t) / 86400000);
  if (daysLeft < 0) {
    const overdueDays = Math.abs(daysLeft);
    if (overdueDays > Number(graceDays ?? 7)) return { state: 'critical', daysLeft };
    return { state: 'overdue', daysLeft };
  }
  if (daysLeft <= Number(dueSoonDays ?? DEFAULT_DUE_SOON_DAYS)) return { state: 'due_soon', daysLeft };
  return { state: 'active', daysLeft };
}