/**
 * ARGUS #1114 - the dashboard's calendar day is the store's day.
 *
 * `startOfLocalDay` / `localDateKey` read the host process timezone. The
 * dashboard server may run in UTC (containers) or any operator zone, so "today"
 * could start 5½ hours off the Colombo day the store trades in, misfiling the
 * first/last hours of every day. These helpers resolve day boundaries in an
 * explicit IANA zone, defaulting to the store zone (Asia/Colombo).
 */

/** The store's trading timezone. Sri Lanka has no DST. */
export const STORE_TIME_ZONE = 'Asia/Colombo';

export interface ZonedDateParts {
  year: number;
  month: number;
  day: number;
}

function pad(value: number): string {
  return String(value).padStart(2, '0');
}

const partsFormatterCache = new Map<string, Intl.DateTimeFormat>();

function partsFormatter(timeZone: string): Intl.DateTimeFormat {
  const cached = partsFormatterCache.get(timeZone);
  if (cached) return cached;
  const formatter = new Intl.DateTimeFormat('en-GB', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  });
  partsFormatterCache.set(timeZone, formatter);
  return formatter;
}

/** Wall-clock date parts of an instant in `timeZone`. */
export function zonedDateParts(
  value: Date,
  timeZone: string = STORE_TIME_ZONE,
): ZonedDateParts {
  const parts = partsFormatter(timeZone).formatToParts(value);
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? '0';
  return {
    year: Number(get('year')),
    month: Number(get('month')),
    day: Number(get('day')),
  };
}

/** `YYYY-MM-DD` calendar key of an instant in `timeZone`. */
export function zonedDateKey(
  value: Date,
  timeZone: string = STORE_TIME_ZONE,
): string {
  const { year, month, day } = zonedDateParts(value, timeZone);
  return `${year}-${pad(month)}-${pad(day)}`;
}

/** Offset (ms) of `timeZone` at an instant: local wall clock minus UTC. */
function zoneOffsetMs(value: Date, timeZone: string): number {
  const parts = partsFormatter(timeZone).formatToParts(value);
  const get = (type: string) => Number(parts.find((part) => part.type === type)?.value ?? '0');
  const asUtc = Date.UTC(
    get('year'),
    get('month') - 1,
    get('day'),
    get('hour'),
    get('minute'),
    get('second'),
  );
  return asUtc - Math.floor(value.getTime() / 1000) * 1000;
}

function startOfDayFromParts(
  year: number,
  month: number,
  day: number,
  timeZone: string,
): Date {
  const base = Date.UTC(year, month - 1, day);
  let instant = base;
  // Two passes settle zones with a DST transition at midnight.
  for (let pass = 0; pass < 2; pass += 1) {
    instant = base - zoneOffsetMs(new Date(instant), timeZone);
  }
  return new Date(instant);
}

/** First instant of the calendar day containing `value`, in `timeZone`. */
export function startOfZonedDay(
  value: Date,
  timeZone: string = STORE_TIME_ZONE,
): Date {
  const { year, month, day } = zonedDateParts(value, timeZone);
  return startOfDayFromParts(year, month, day, timeZone);
}

/** Last millisecond of the calendar day containing `value`, in `timeZone`. */
export function endOfZonedDay(
  value: Date,
  timeZone: string = STORE_TIME_ZONE,
): Date {
  const { year, month, day } = zonedDateParts(value, timeZone);
  const next = new Date(Date.UTC(year, month - 1, day + 1));
  const nextStart = startOfDayFromParts(
    next.getUTCFullYear(),
    next.getUTCMonth() + 1,
    next.getUTCDate(),
    timeZone,
  );
  return new Date(nextStart.getTime() - 1);
}
