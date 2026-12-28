import type { BillingSeverity } from '@infra/shared';

/**
 * Coverage severity for one upcoming dated charge.
 *
 * A missing balance is expected for manual providers and postpaid accounts.
 * They still get the normal three-day reminder. A known shortfall always counts.
 */
export function chargeSeverity(
  covered: boolean | null,
  daysUntil: number,
  isPostpaid: boolean,
  providerKind: string,
): BillingSeverity {
  if (covered === false && daysUntil <= 7) return 'critical';
  if (covered === null && providerKind !== 'manual' && !isPostpaid && daysUntil <= 7)
    return 'critical';
  if (covered === false || daysUntil <= 3) return 'warning';
  return 'ok';
}
