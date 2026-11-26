/**
 * Attendance presentation helpers (ARGUS #360).
 *
 * The timeclock history table used `toLocaleDateString('en-LK')`, which renders
 * `11/14/2026`, while the staff detail header renders `Nov 14, 2026`. Shift
 * references were an 8-character slice of the id, which is not meaningful to a
 * manager reviewing a day.
 */

export interface AttendanceShiftReference {
  id: string;
  openedAt: string;
  closedAt: string | null;
}

export function formatAttendanceDate(iso: string | Date | null | undefined): string {
  if (!iso) return '-';
  const date = iso instanceof Date ? iso : new Date(iso);
  if (Number.isNaN(date.getTime())) return '-';
  return date.toLocaleDateString('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

/**
 * A `YYYY-MM-DD` calendar day rendered day-first (`14 Nov 2026`) without a
 * timezone shift. Date-only values are local calendar days, so the label always
 * matches the day the attendance screen and CSV selected (ARGUS #1230/#1231).
 */
export function formatAttendanceDayLabel(value: string | null | undefined): string {
  if (!value) return '-';
  const date = /^\d{4}-\d{2}-\d{2}$/.test(value)
    ? new Date(`${value}T00:00:00`)
    : new Date(value);
  if (Number.isNaN(date.getTime())) return '-';
  return formatAttendanceDate(date);
}

/** Time of day in the same 12-hour form the attendance screen uses. */
export function formatAttendanceTime(iso: string | Date | null | undefined): string {
  if (!iso) return '-';
  const date = iso instanceof Date ? iso : new Date(iso);
  if (Number.isNaN(date.getTime())) return '-';
  return date.toLocaleTimeString('en-LK', {
    hour: '2-digit',
    minute: '2-digit',
  });
}

/** `STOCK_CLERK` → `Stock Clerk`. */
export function formatAttendanceRoleLabel(role: string | null | undefined): string {
  if (!role) return '-';
  return role
    .trim()
    .split(/[_\-\s]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1).toLowerCase())
    .join(' ');
}

export function formatAttendanceDateTime(iso: string | Date | null | undefined): string {
  if (!iso) return '-';
  const date = iso instanceof Date ? iso : new Date(iso);
  if (Number.isNaN(date.getTime())) return '-';
  return `${formatAttendanceDate(date)}, ${date.toLocaleTimeString('en-GB', {
    hour: '2-digit',
    minute: '2-digit',
  })}`;
}

/**
 * Human-readable shift label: `Shift 14 Nov 2026, 09:00` plus the full id as a
 * tooltip. Falls back to the id when the opened time is unavailable.
 */
export function shiftReferenceLabel(
  shift: AttendanceShiftReference | null | undefined,
): { label: string; title: string } {
  if (!shift) return { label: '-', title: '' };
  const opened = new Date(shift.openedAt);
  if (Number.isNaN(opened.getTime())) {
    return { label: `Shift ${shift.id.slice(0, 8)}`, title: shift.id };
  }
  return { label: `Shift ${formatAttendanceDateTime(opened)}`, title: shift.id };
}
