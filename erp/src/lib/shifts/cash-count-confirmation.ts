/**
 * ARGUS #1137: a closing cash count far from the expected drawer total is more
 * often a typo (a missing digit / a decimal slip) than a real discrepancy, so
 * closing requires an explicit confirmation above this bound. Shared by the
 * close route/service and the POS close dialog so both agree.
 */
export const CASH_COUNT_CONFIRMATION_THRESHOLD = 1000;

/** True when the counted-vs-expected difference needs an explicit confirmation. */
export function cashCountNeedsConfirmation(difference: number): boolean {
  return Number.isFinite(difference) && Math.abs(difference) >= CASH_COUNT_CONFIRMATION_THRESHOLD;
}
