import { describe, expect, it } from 'vitest';

import {
  DEFAULT_ATTENDANCE_CALENDAR,
  buildAttendanceCalendarRows,
  countNoPayDays,
  deriveAttendanceStatus,
  enumerateDateRange,
  isWorkingDay,
  normalizeAttendanceCalendar,
  parseAttendanceCalendar,
  summarizeScheduledAttendance,
  type AttendanceCalendarSettings,
} from '@/lib/attendance/attendanceCalendar.core';
import { deriveNoPayDays } from '@/lib/payroll/calculations';

/**
 * ARGUS #348 — weekends/holidays must never be Absent, future days must not be
 * Absent, and the monthly report must agree with the daily view.
 */

// 2026-11-16 is a Monday.
const MONDAY = '2026-11-16';
const SATURDAY = '2026-11-21';
const SUNDAY = '2026-11-22';
const TODAY = '2026-11-20'; // Friday

const MON_FRI: AttendanceCalendarSettings = {
  workingDays: [1, 2, 3, 4, 5],
  holidays: [],
  fullDayMinutes: 480,
  halfDayMinutes: 240,
  maxShiftMinutes: 960,
};

function status(
  date: string,
  overrides: {
    hasPunches?: boolean;
    workedMinutes?: number;
    override?: Parameters<typeof deriveAttendanceStatus>[0]['override'];
    calendar?: AttendanceCalendarSettings;
    today?: string;
    employedFrom?: string | null | undefined;
  } = {},
) {
  return deriveAttendanceStatus({
    date,
    today: overrides.today ?? TODAY,
    hasPunches: overrides.hasPunches ?? false,
    workedMinutes: overrides.workedMinutes,
    override: overrides.override ?? null,
    calendar: overrides.calendar ?? MON_FRI,
    employedFrom: overrides.employedFrom,
  });
}

describe('parseAttendanceCalendar', () => {
  it('defaults to Mon-Fri with no holidays', () => {
    expect(parseAttendanceCalendar(null)).toEqual(DEFAULT_ATTENDANCE_CALENDAR);
    expect(parseAttendanceCalendar({})).toEqual(DEFAULT_ATTENDANCE_CALENDAR);
    expect(parseAttendanceCalendar({ attendance: {} })).toEqual(DEFAULT_ATTENDANCE_CALENDAR);
  });

  it('reads configured working days and holidays', () => {
    expect(
      parseAttendanceCalendar({
        attendance: { workingDays: [6, 1, 2, 3, 4, 5], holidays: ['2026-12-25', '2026-04-13'] },
      }),
    ).toEqual({
      workingDays: [1, 2, 3, 4, 5, 6],
      holidays: ['2026-04-13', '2026-12-25'],
      fullDayMinutes: 480,
      halfDayMinutes: 240,
      maxShiftMinutes: 960,
    });
  });

  it('reads configurable full/half-day thresholds and maximum shift', () => {
    expect(
      parseAttendanceCalendar({
        attendance: {
          workingDays: [1],
          holidays: [],
          fullDayMinutes: 420,
          halfDayMinutes: 180,
          maxShiftMinutes: 720,
        },
      }),
    ).toMatchObject({ fullDayMinutes: 420, halfDayMinutes: 180, maxShiftMinutes: 720 });
  });

  it('clamps the maximum shift to a sane window', () => {
    expect(
      parseAttendanceCalendar({ attendance: { maxShiftMinutes: 5 } }).maxShiftMinutes,
    ).toBe(60);
    expect(
      parseAttendanceCalendar({ attendance: { maxShiftMinutes: 5000 } }).maxShiftMinutes,
    ).toBe(1440);
  });

  it('keeps the half-day threshold below the full-day threshold', () => {
    expect(
      parseAttendanceCalendar({
        attendance: { workingDays: [1], fullDayMinutes: 300, halfDayMinutes: 400 },
      }),
    ).toMatchObject({ fullDayMinutes: 300, halfDayMinutes: 150 });
  });

  it('drops invalid weekdays/holidays and falls back for an empty working week', () => {
    expect(
      parseAttendanceCalendar({
        attendance: { workingDays: [0, 8, '2', 'x'], holidays: ['25-12-2026', '2026-12-25'] },
      }),
    ).toMatchObject({ workingDays: [2], holidays: ['2026-12-25'] });

    expect(
      parseAttendanceCalendar({ attendance: { workingDays: [0, 9], holidays: [] } }),
    ).toEqual(DEFAULT_ATTENDANCE_CALENDAR);
  });

  it('normalizes a submitted calendar', () => {
    expect(
      normalizeAttendanceCalendar({ workingDays: [7, 7, 3], holidays: ['2026-01-01', 'bad'] }),
    ).toMatchObject({ workingDays: [3, 7], holidays: ['2026-01-01'] });
  });
});

describe('working day + holiday calendar', () => {
  it('treats Mon-Fri as working and the weekend as off', () => {
    expect(isWorkingDay(MONDAY, MON_FRI)).toBe(true);
    expect(isWorkingDay('2026-11-19', MON_FRI)).toBe(true);
    expect(isWorkingDay(SATURDAY, MON_FRI)).toBe(false);
    expect(isWorkingDay(SUNDAY, MON_FRI)).toBe(false);
  });

  it('treats a tenant that works Saturdays', () => {
    const monSat = { ...MON_FRI, workingDays: [1, 2, 3, 4, 5, 6] };
    expect(isWorkingDay(SATURDAY, monSat)).toBe(true);
    expect(isWorkingDay(SUNDAY, monSat)).toBe(false);
  });

  it('treats a configured holiday as non-working', () => {
    const calendar = { ...MON_FRI, holidays: [MONDAY] };
    expect(status(MONDAY, { calendar })).toBe('HOLIDAY');
  });
});

describe('deriveAttendanceStatus', () => {
  it('marks a past working day with no punch absent', () => {
    expect(status(MONDAY)).toBe('ABSENT');
  });

  it('marks a full working day with a punch present', () => {
    expect(status(MONDAY, { hasPunches: true, workedMinutes: 480 })).toBe('PRESENT');
  });

  it('never marks weekends absent', () => {
    expect(status(SATURDAY)).toBe('OFF');
    expect(status(SUNDAY)).toBe('OFF');
  });

  it('never grades a weekend someone actually worked (ARGUS #1227/#1242)', () => {
    const pastSaturday = '2026-11-14'; // Saturday before TODAY
    // A short weekend punch used to grade INSUFFICIENT, which read as Absent
    // and became a payroll no-pay day.
    expect(status(pastSaturday, { hasPunches: true, workedMinutes: 4 })).toBe('OFF');
    expect(status(pastSaturday, { hasPunches: true, workedMinutes: 480 })).toBe('OFF');
  });

  it('never marks future working days absent', () => {
    expect(status('2026-11-23')).toBe('SCHEDULED');
  });

  it('keeps future weekends off rather than absent', () => {
    expect(status('2026-11-28')).toBe('OFF');
  });

  it('treats explicit overrides as authoritative, even on a weekend/future', () => {
    expect(status(SATURDAY, { override: 'ABSENT' })).toBe('ABSENT');
    expect(status('2026-11-23', { override: 'LEAVE' })).toBe('LEAVE');
    expect(status(MONDAY, { hasPunches: true, override: 'HALF_DAY' })).toBe('HALF_DAY');
  });

  it('marks days before employment as off, not absent', () => {
    expect(status(MONDAY, { employedFrom: '2026-11-18' })).toBe('OFF');
    expect(status('2026-11-19', { employedFrom: '2026-11-18' })).toBe('ABSENT');
  });
});

describe('summarizeScheduledAttendance', () => {
  it('ignores weekend/future rows and counts manual weekday overrides as recorded', () => {
    // Mon 16 Nov 2026 .. Sun 22 Nov 2026, today Fri 20.
    const rows = [
      { date: '2026-11-16', status: 'PRESENT' as const, punches: 1, hasOverride: false },
      { date: '2026-11-17', status: 'ABSENT' as const, punches: 0, hasOverride: false },
      { date: '2026-11-18', status: 'HALF_DAY' as const, punches: 0, hasOverride: true },
      { date: '2026-11-19', status: 'ABSENT' as const, punches: 0, hasOverride: true },
      { date: '2026-11-20', status: 'SCHEDULED' as const, punches: 0, hasOverride: false },
      { date: '2026-11-21', status: 'HALF_DAY' as const, punches: 0, hasOverride: true },
      { date: '2026-11-22', status: 'ABSENT' as const, punches: 0, hasOverride: true },
    ];
    expect(summarizeScheduledAttendance(rows, MON_FRI)).toEqual({
      expectedWorkingDays: 4,
      recordedDays: 3,
      absentDays: 2,
      halfDays: 1,
    });
  });

  it('does not count a short weekend punch as an expected or recorded working day', () => {
    const rows = [
      { date: '2026-11-16', status: 'ABSENT' as const, punches: 0, hasOverride: false },
      { date: '2026-11-21', status: 'OFF' as const, punches: 1, hasOverride: false },
    ];
    expect(summarizeScheduledAttendance(rows, MON_FRI)).toEqual({
      expectedWorkingDays: 1,
      recordedDays: 0,
      absentDays: 1,
      halfDays: 0,
    });
  });
});

describe('buildAttendanceCalendarRows', () => {
  // Mon 16 … Sun 22 Nov 2026, evaluated after the week so the weekend is in the
  // past. Punches on Monday and Tuesday only.
  const WEEK_TODAY = '2026-11-23';
  const week = buildAttendanceCalendarRows({
    from: MONDAY,
    to: SUNDAY,
    today: WEEK_TODAY,
    calendar: MON_FRI,
    punchDates: new Set([MONDAY, '2026-11-17']),
    workedMinutesByDate: new Map([
      [MONDAY, 480],
      ['2026-11-17', 480],
    ]),
  });

  it('emits every day of the range (weekends as OFF)', () => {
    expect(week.rows).toHaveLength(7);
    expect(week.rows.map((row) => row.date)).toEqual(enumerateDateRange(MONDAY, SUNDAY));
  });

  it('matches the daily derivation for every date', () => {
    for (const row of week.rows) {
      expect(row.status).toBe(
        deriveAttendanceStatus({
          date: row.date,
          today: WEEK_TODAY,
          hasPunches: row.hasPunches,
          workedMinutes: row.hasPunches ? 480 : 0,
          calendar: MON_FRI,
        }),
      );
    }
  });

  it('counts two present, three absent and the weekend as off', () => {
    expect(week.counts).toEqual({
      present: 2,
      absent: 3,
      insufficient: 0,
      leave: 0,
      halfDay: 0,
      holiday: 0,
      off: 2,
      scheduled: 0,
    });
  });

  it('omits future days unless they have an override', () => {
    const current = buildAttendanceCalendarRows({
      from: '2026-11-19',
      to: '2026-11-30',
      today: TODAY,
      calendar: MON_FRI,
      punchDates: new Set(['2026-11-19']),
      overrides: new Map([['2026-11-25', 'LEAVE' as const]]),
    });

    const dates = current.rows.map((row) => row.date);
    expect(dates).toContain('2026-11-20');
    expect(dates).not.toContain('2026-11-21'); // future Saturday
    expect(dates).not.toContain('2026-11-23'); // future Monday
    expect(dates).toContain('2026-11-25'); // explicit future override
    expect(current.counts.scheduled).toBe(0);
  });

  it('counts a configured holiday as holiday and not absent', () => {
    const calendar = { ...MON_FRI, holidays: ['2026-11-17'] };
    const result = buildAttendanceCalendarRows({
      from: MONDAY,
      to: '2026-11-18',
      today: TODAY,
      calendar,
      punchDates: new Set([MONDAY]),
      workedMinutesByDate: new Map([[MONDAY, 480]]),
    });

    expect(result.rows.map((row) => row.status)).toEqual(['PRESENT', 'HOLIDAY', 'ABSENT']);
    expect(result.counts.holiday).toBe(1);
    expect(result.counts.absent).toBe(1);
  });

  it('matches the daily absent count for a no-punch month segment', () => {
    // The live defect: a month with no punches must not report 0 absences.
    const monthStart = '2026-11-02';
    const result = buildAttendanceCalendarRows({
      from: monthStart,
      to: TODAY,
      today: TODAY,
      calendar: MON_FRI,
      punchDates: new Set(),
    });

    expect(result.counts.present).toBe(0);
    expect(result.counts.absent).toBeGreaterThan(0);
    expect(result.counts.off).toBeGreaterThan(0); // weekends
  });

  it('covers a whole no-punch past month: 21 working days absent, 9 weekend days off', () => {
    // ARGUS #343: the monthly attendance/payslip report must walk the calendar
    // for the entire month, not emit only punched/override dates.
    const result = buildAttendanceCalendarRows({
      from: '2026-11-01',
      to: '2026-11-30',
      today: '2026-12-01',
      calendar: MON_FRI,
      punchDates: new Set(),
    });

    expect(result.rows).toHaveLength(30);
    expect(result.counts).toEqual({
      present: 0,
      absent: 21,
      insufficient: 0,
      leave: 0,
      halfDay: 0,
      holiday: 0,
      off: 9,
      scheduled: 0,
    });
  });

  it('excludes a configured holiday from a no-punch month absence count', () => {
    const result = buildAttendanceCalendarRows({
      from: '2026-11-01',
      to: '2026-11-30',
      today: '2026-12-01',
      calendar: { ...MON_FRI, holidays: ['2026-11-17'] },
      punchDates: new Set(),
    });

    expect(result.counts.absent).toBe(20);
    expect(result.counts.holiday).toBe(1);
    expect(result.counts.present).toBe(0);
    expect(result.counts.off).toBe(9);
  });

  it('keeps a no-punch current month from counting future days as absent', () => {
    const result = buildAttendanceCalendarRows({
      from: '2026-11-01',
      to: '2026-11-30',
      today: TODAY,
      calendar: MON_FRI,
      punchDates: new Set(),
    });

    // TODAY (2026-11-19) and later working days are not absences yet.
    const futureAbsent = result.rows.filter(
      (row) => row.date > TODAY && row.status === 'ABSENT',
    );
    expect(futureAbsent).toHaveLength(0);
    expect(result.counts.scheduled).toBe(0);
  });
});

/**
 * ARGUS #350 — any punch (even 0 minutes) used to count as a full Present day.
 * Past days are now graded by worked minutes; today stays provisional.
 */
describe('hour-based status (ARGUS #350)', () => {
  it('does not count a zero-minute punch as Present', () => {
    expect(status(MONDAY, { hasPunches: true, workedMinutes: 0 })).toBe('INSUFFICIENT');
  });

  it('treats a day below the half-day threshold as insufficient hours', () => {
    expect(status(MONDAY, { hasPunches: true, workedMinutes: 4 })).toBe('INSUFFICIENT');
    expect(status(MONDAY, { hasPunches: true, workedMinutes: 239 })).toBe('INSUFFICIENT');
  });

  it('marks exactly the half-day threshold as Half Day', () => {
    expect(status(MONDAY, { hasPunches: true, workedMinutes: 240 })).toBe('HALF_DAY');
    expect(status(MONDAY, { hasPunches: true, workedMinutes: 479 })).toBe('HALF_DAY');
  });

  it('marks exactly the full-day threshold as Present', () => {
    expect(status(MONDAY, { hasPunches: true, workedMinutes: 480 })).toBe('PRESENT');
    expect(status(MONDAY, { hasPunches: true, workedMinutes: 600 })).toBe('PRESENT');
  });

  it('keeps an explicit override authoritative over the hours', () => {
    expect(
      status(MONDAY, { hasPunches: true, workedMinutes: 4, override: 'PRESENT' }),
    ).toBe('PRESENT');
    expect(
      status(MONDAY, { hasPunches: true, workedMinutes: 600, override: 'HALF_DAY' }),
    ).toBe('HALF_DAY');
  });

  it('keeps today provisional so an early clock-in is not penalised', () => {
    expect(
      status(TODAY, { hasPunches: true, workedMinutes: 30, today: TODAY }),
    ).toBe('PRESENT');
  });

  it('honours tenant-configured thresholds', () => {
    const calendar = { ...MON_FRI, fullDayMinutes: 420, halfDayMinutes: 180 };
    expect(status(MONDAY, { hasPunches: true, workedMinutes: 180, calendar })).toBe('HALF_DAY');
    expect(status(MONDAY, { hasPunches: true, workedMinutes: 200, calendar })).toBe('HALF_DAY');
    expect(status(MONDAY, { hasPunches: true, workedMinutes: 420, calendar })).toBe('PRESENT');
    expect(status(MONDAY, { hasPunches: true, workedMinutes: 179, calendar })).toBe('INSUFFICIENT');
  });
});

describe('payroll consistency (ARGUS #350)', () => {
  it('counts insufficient-hours days as no-pay days alongside true absences', () => {
    const weekStart = '2026-11-16';
    const result = buildAttendanceCalendarRows({
      from: weekStart,
      to: '2026-11-20',
      today: '2026-11-23',
      calendar: MON_FRI,
      punchDates: new Set(['2026-11-16', '2026-11-17', '2026-11-18', '2026-11-20']),
      workedMinutesByDate: new Map([
        ['2026-11-16', 480], // full
        ['2026-11-17', 240], // half
        ['2026-11-18', 0], // punched but zero minutes
        ['2026-11-20', 100], // below half
        // Thursday: no punch at all
      ]),
    });

    expect(result.counts).toEqual({
      present: 1,
      absent: 1,
      insufficient: 2,
      leave: 0,
      halfDay: 1,
      holiday: 0,
      off: 0,
      scheduled: 0,
    });
    expect(countNoPayDays(result.counts)).toBe(3);
    // Payroll deducts absent + 0.5 × half-day = 3.5 days.
    expect(deriveNoPayDays(countNoPayDays(result.counts), result.counts.halfDay).toNumber()).toBe(
      3.5,
    );
  });
});
