/**
 * ARGUS #1249: expense dates are calendar days in the store's time zone
 * (Asia/Colombo), not UTC. `new Date().toISOString()` is still the previous
 * day until 05:30 local, so the new-expense form and the export filename
 * defaulted to the wrong day.
 */
export const EXPENSE_TIME_ZONE = 'Asia/Colombo';

/** Today's YYYY-MM-DD in the store time zone. */
export function formatExpenseDayYmd(
  date: Date = new Date(),
  timeZone: string = EXPENSE_TIME_ZONE,
): string {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const part = (type: 'year' | 'month' | 'day') =>
    parts.find((entry) => entry.type === type)?.value ?? '';
  return `${part('year')}-${part('month')}-${part('day')}`;
}
