/**
 * ARGUS #1278 - the Audit Log's date filters mean the Colombo calendar day.
 *
 * `startDate=2026-11-26` used to become `2026-11-26T00:00:00.000Z`, while the
 * table renders every row in the store's Asia/Colombo time (UTC+05:30). The
 * first 5h30m of 26 Nov local time therefore fell into the 25 Nov filter, and
 * the selected day's own entries disappeared. Date-only filters now expand to
 * the Colombo day boundaries; full ISO timestamps remain exact instants.
 */

import { ApiError } from '@/lib/api/errors';

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}(T.*)?$/;
const DATE_ONLY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** Sri Lanka has no DST: the store's calendar day is always UTC+05:30. */
const COLOMBO_OFFSET = '+05:30';

export type AuditDayEdge = 'start' | 'end';

export function auditDayBoundary(
  raw: string | null | undefined,
  edge: AuditDayEdge,
  paramName: string,
): Date | undefined {
  const value = raw?.trim();
  if (!value) return undefined;

  if (!ISO_DATE_RE.test(value)) {
    throw ApiError.badRequest(`Query parameter "${paramName}" must be an ISO date (YYYY-MM-DD)`);
  }

  const dateOnly = DATE_ONLY_RE.exec(value);
  if (!dateOnly) {
    const instant = new Date(value);
    if (Number.isNaN(instant.getTime())) {
      throw ApiError.badRequest(`Query parameter "${paramName}" is not a valid date`);
    }
    return instant;
  }

  const [, year, month, day] = dateOnly;
  const utc = new Date(Date.UTC(Number(year), Number(month) - 1, Number(day)));
  if (
    utc.getUTCFullYear() !== Number(year) ||
    utc.getUTCMonth() + 1 !== Number(month) ||
    utc.getUTCDate() !== Number(day)
  ) {
    throw ApiError.badRequest(`Query parameter "${paramName}" is not a real calendar date`);
  }

  const time = edge === 'start' ? '00:00:00.000' : '23:59:59.999';
  return new Date(`${value}T${time}${COLOMBO_OFFSET}`);
}
