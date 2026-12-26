/**
 * Payroll month contract (ARGUS #382).
 *
 * A payroll run is a monthly snapshot, so the month is always a `YYYY-MM` key
 * that cannot be in the future. The Run Payroll page already capped its native
 * month input; these helpers move the same rule to the API so a crafted request
 * cannot preview or generate a future month, and keep the pickers' maximum in
 * sync with the server.
 */

export const PAYROLL_MONTH_PATTERN = /^\d{4}-(0[1-9]|1[0-2])$/;

const LONG_MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
] as const;

/** `2026-09` → `September 2026` for user-facing report headings. */
export function payrollMonthLabel(month: string): string {
  const match = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(month);
  if (!match) return month;
  const monthName = LONG_MONTHS[Number(match[2]) - 1];
  if (!monthName) return month;
  return `${monthName} ${match[1]}`;
}

/**
 * UTC-midnight bounds for the `@db.Date` PayrollRun period columns. Storing a
 * local-midnight Date shifted `periodStart` to the previous day in UTC+ zones
 * (e.g. 2026-12-01 became 2026-11-30) and made payslips/exports show the wrong
 * month. DATE columns must be written from the plain calendar month key.
 */
export function payrollMonthRangeDates(month: string): {
  periodStart: Date;
  periodEnd: Date;
} {
  const match = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(month);
  if (!match) {
    const now = new Date();
    return payrollMonthRangeDates(currentPayrollMonth(now));
  }
  const year = Number(match[1]);
  const monthIndex = Number(match[2]) - 1;
  return {
    periodStart: new Date(Date.UTC(year, monthIndex, 1)),
    periodEnd: new Date(Date.UTC(year, monthIndex + 1, 0)),
  };
}

export type PayrollMonthProblem = 'INVALID' | 'FUTURE';

export type PayrollMonthResult =
  | { ok: true; month: string }
  | { ok: false; problem: PayrollMonthProblem; message: string };

/** Current month in the caller's local calendar, as `YYYY-MM`. */
export function currentPayrollMonth(now: Date = new Date()): string {
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
}

function monthKey(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
}

/**
 * Validate a requested month. `null`/empty means "current month", matching the
 * preview and generate endpoints.
 */
export function validatePayrollMonth(
  value: string | null | undefined,
  now: Date = new Date(),
): PayrollMonthResult {
  const month = value?.trim() || currentPayrollMonth(now);
  if (!PAYROLL_MONTH_PATTERN.test(month)) {
    return { ok: false, problem: 'INVALID', message: 'month must be YYYY-MM' };
  }
  if (month > monthKey(now)) {
    return {
      ok: false,
      problem: 'FUTURE',
      message: 'Payroll cannot be prepared for a future month',
    };
  }
  return { ok: true, month };
}
