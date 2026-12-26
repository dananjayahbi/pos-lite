'use client';

import { useMemo, useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { CalendarDays, CalendarPlus, Download, LogIn, LogOut, Pencil, Settings2 } from 'lucide-react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { ErrorBoundary } from '@/components/ErrorBoundary';
import { usePermissions } from '@/hooks/usePermissions';
import { PERMISSIONS } from '@/lib/constants/permissions';
import { describeApiFailure, readJsonBody } from '@/lib/api/safe-response';
import { staffDisplayName } from '@/lib/utils/staff-name';
import {
  type AttendanceCalendarSettings,
  type AttendanceDisplayStatus,
} from '@/lib/attendance/attendanceCalendar.core';
import { formatAttendanceDayLabel } from '@/lib/attendance/attendancePresentation.core';
import { summarizeDailyAttendance } from '@/lib/attendance/attendanceSummary.core';
import { resolveAttendanceDateRange } from '@/lib/attendance/attendanceRange.core';
import { summarizePunchIntervals } from '@/lib/attendance/punchIntervals.core';
import {
  AttendanceStatusDialog,
  type AttendanceStatusValue,
} from '@/components/staff/AttendanceStatusDialog';
import { AttendanceAdjustDialog } from '@/components/staff/AttendanceAdjustDialog';

interface AttendanceRecord {
  id: string;
  clockedInAt: string;
  clockedOutAt: string | null;
  notes: string | null;
  durationMinutes: number;
  isOpen: boolean;
  needsReview: boolean;
}

interface AttendanceRow {
  userId: string;
  email: string;
  fullName: string | null;
  role: string;
  status: AttendanceDisplayStatus;
  clockInAt: string | null;
  clockOutAt: string | null;
  totalMinutes: number;
  regularMinutes: number;
  overtimeMinutes: number;
  /** Explicit status cleared or capped the punched minutes (ARGUS #358). */
  hoursAdjusted: boolean;
  needsReview: boolean;
  records: AttendanceRecord[];
  attendance: { id: string; status: AttendanceStatusValue; notes: string | null } | null;
}

interface AttendanceResponse {
  date: string;
  standardWorkdayMinutes: number;
  maxShiftMinutes: number;
  isWorkingDay: boolean;
  isHoliday: boolean;
  isFuture: boolean;
  calendar: AttendanceCalendarSettings;
  staff: AttendanceRow[];
}

const STATUS_LABEL: Record<AttendanceDisplayStatus, string> = {
  PRESENT: 'Present',
  ABSENT: 'Absent',
  LEAVE: 'Leave',
  HALF_DAY: 'Half Day',
  HOLIDAY: 'Holiday',
  OFF: 'Off',
  SCHEDULED: 'Scheduled',
  INSUFFICIENT: 'Insufficient hours',
};

const STATUS_CLASS: Record<AttendanceDisplayStatus, string> = {
  PRESENT: 'border border-green-200 bg-green-100 text-green-800',
  ABSENT: 'border border-red-200 bg-red-100 text-red-800',
  LEAVE: 'border border-amber-200 bg-amber-100 text-amber-800',
  HALF_DAY: 'border border-blue-200 bg-blue-100 text-blue-800',
  HOLIDAY: 'border border-slate-200 bg-slate-100 text-slate-700',
  OFF: 'border border-slate-200 bg-slate-50 text-slate-600',
  SCHEDULED: 'border border-sky-200 bg-sky-50 text-sky-700',
  INSUFFICIENT: 'border border-orange-200 bg-orange-100 text-orange-800',
};

/** Bulk markable statuses; HOLIDAY here is a per-staff status, not the calendar. */
const BULK_STATUSES: AttendanceStatusValue[] = [
  'LEAVE',
  'HALF_DAY',
  'ABSENT',
  'HOLIDAY',
  'PRESENT',
];

function todayYmd(): string {
  const now = new Date();
  const offset = now.getTimezoneOffset() * 60_000;
  return new Date(now.getTime() - offset).toISOString().slice(0, 10);
}

function formatTime(iso: string): string {
  return new Date(iso).toLocaleTimeString('en-LK', {
    hour: '2-digit',
    minute: '2-digit',
  });
}

function formatMinutes(minutes: number): string {
  const hours = Math.floor(minutes / 60);
  const remaining = minutes % 60;
  return `${hours}h ${remaining}m`;
}

function roleLabel(role: string): string {
  return role
    .toLowerCase()
    .split('_')
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');
}

export default function TimeclockPage() {
  const queryClient = useQueryClient();
  const { hasPermission, isLoading: permissionsLoading } = usePermissions();
  const canManage =
    !permissionsLoading && hasPermission(PERMISSIONS.STAFF.manageAttendance);

  const [date, setDate] = useState(todayYmd());
  const [adjustRow, setAdjustRow] = useState<AttendanceRow | null>(null);
  const [statusRow, setStatusRow] = useState<AttendanceRow | null>(null);
  const [punchesRow, setPunchesRow] = useState<AttendanceRow | null>(null);
  const [selectedUserIds, setSelectedUserIds] = useState<string[]>([]);
  const [bulkStatus, setBulkStatus] = useState<AttendanceStatusValue>('LEAVE');
  const [exportFrom, setExportFrom] = useState('');
  const [exportTo, setExportTo] = useState('');
  const [exportError, setExportError] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);

  const { data, isLoading, error, refetch } = useQuery<{
    success: boolean;
    data: AttendanceResponse;
  }>({
    queryKey: ['attendance', date],
    queryFn: async () => {
      const res = await fetch(
        `/api/store/timeclock/attendance?date=${encodeURIComponent(date)}`,
      );
      // ARGUS #353: check the status before parsing. A non-JSON error body is
      // tolerated and becomes a human message, never a raw parser error.
      const parsed = await readJsonBody<{
        success: boolean;
        data: AttendanceResponse;
        error?: { message?: string };
      }>(res);
      if (!res.ok || !parsed.ok || !parsed.value?.success) {
        throw new Error(
          describeApiFailure({
            ok: res.ok,
            status: res.status,
            body: parsed.ok ? parsed.value : null,
            fallback: 'Attendance could not be loaded',
          }),
        );
      }
      return parsed.value;
    },
  });

  const rows = useMemo(() => data?.data?.staff ?? [], [data]);
  const dayInfo = data?.data;
  const canMarkHoliday = canManage && Boolean(dayInfo?.isWorkingDay) && !dayInfo?.isHoliday;

  // ARGUS #359: the global header has a clock widget, but the Attendance page
  // should let the person clock in/out where they review their own day.
  // ARGUS #1228: a failed status request must not look like "Not clocked in" —
  // that invites a duplicate clock-in. Track the query error explicitly and
  // keep the clock buttons out of reach until the real status is known.
  const {
    data: selfStatus,
    error: selfStatusError,
    isLoading: selfStatusLoading,
    refetch: refetchSelfStatus,
  } = useQuery<{
    success: boolean;
    data: {
      clockedInAt: string | null;
      openRecordId: string | null;
      needsReview: boolean;
    };
  }>({
    queryKey: ['timeclock-me'],
    queryFn: async () => {
      const res = await fetch('/api/store/timeclock/me');
      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.error?.message ?? 'Clock status could not be loaded');
      }
      return json;
    },
  });

  const clockInMutation = useMutation({
    mutationFn: async () => {
      const res = await fetch('/api/store/timeclock/clock-in', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.error?.message ?? 'Clock-in failed');
      }
      return json;
    },
    onSuccess: () => {
      toast.success('Clocked in');
      invalidate();
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const clockOutMutation = useMutation({
    mutationFn: async () => {
      const res = await fetch('/api/store/timeclock/clock-out', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.error?.message ?? 'Clock-out failed');
      }
      return json;
    },
    onSuccess: () => {
      toast.success('Clocked out');
      invalidate();
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const bulkStatusMutation = useMutation({
    mutationFn: async (input: { userIds: string[]; status: AttendanceStatusValue }) => {
      for (const userId of input.userIds) {
        const res = await fetch('/api/store/timeclock/attendance', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ userId, date, status: input.status }),
        });
        const json = await res.json();
        if (!res.ok || !json.success) {
          throw new Error(json.error?.message ?? 'Bulk attendance update failed');
        }
      }
      return input.userIds.length;
    },
    onSuccess: (count) => {
      toast.success(`Marked ${count} staff member${count === 1 ? '' : 's'} as ${STATUS_LABEL[bulkStatus]}`);
      setSelectedUserIds([]);
      invalidate();
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const {
    data: calendarData,
    isLoading: calendarLoading,
    error: calendarError,
    refetch: refetchCalendar,
  } = useQuery<{ success: boolean; data: AttendanceCalendarSettings }>({
    queryKey: ['attendance-settings'],
    queryFn: async () => {
      const res = await fetch('/api/store/timeclock/settings');
      const parsed = await readJsonBody<{
        success: boolean;
        data: AttendanceCalendarSettings;
        error?: { message?: string };
      }>(res);
      if (!res.ok || !parsed.ok || !parsed.value?.success) {
        throw new Error(
          describeApiFailure({
            ok: res.ok,
            status: res.status,
            body: parsed.ok ? parsed.value : null,
            fallback: 'Attendance calendar could not be loaded',
          }),
        );
      }
      return parsed.value;
    },
    enabled: canManage,
  });

  const markHolidayMutation = useMutation({
    mutationFn: async (holidayDate: string) => {
      const calendar = dayInfo?.calendar ?? calendarData?.data;
      const holidays = new Set(calendar?.holidays ?? []);
      holidays.add(holidayDate);
      const res = await fetch('/api/store/timeclock/settings', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          workingDays: calendar?.workingDays ?? [1, 2, 3, 4, 5],
          holidays: [...holidays].sort(),
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.error?.message ?? 'Failed to mark the date as a holiday');
      }
      return json;
    },
    onSuccess: () => {
      toast.success(`${formatAttendanceDayLabel(date)} is now a holiday  -  no absences were recorded.`);
      queryClient.invalidateQueries({ queryKey: ['attendance'] });
      queryClient.invalidateQueries({ queryKey: ['attendance-settings'] });
    },
    onError: (err: Error) => toast.error(err.message),
  });

  // ARGUS #354: one pure summary counts every row once, including Holiday,
  // Off and Scheduled, so the cards reconcile to the active headcount.
  const summary = useMemo(() => summarizeDailyAttendance(rows), [rows]);
  const reviewCount = rows.filter((row) => row.needsReview).length;

  const invalidate = () => {
    queryClient.invalidateQueries({ queryKey: ['attendance'] });
    queryClient.invalidateQueries({ queryKey: ['attendance-settings'] });
    queryClient.invalidateQueries({ queryKey: ['timeclock-me'] });
  };

  const punchesSummary = punchesRow
    ? summarizePunchIntervals(punchesRow.records)
    : null;

  // ARGUS #1229: validate the range before requesting, and download via a blob
  // so a 4xx/5xx JSON error is shown inline instead of saved as a CSV file.
  const handleExport = async () => {
    const range = resolveAttendanceDateRange({
      from: exportFrom || date,
      to: exportTo || date,
    });
    if (!range.ok) {
      setExportError(range.message);
      return;
    }
    setExportError(null);
    setExporting(true);
    try {
      const res = await fetch(
        `/api/store/timeclock/attendance/export?from=${encodeURIComponent(
          range.from,
        )}&to=${encodeURIComponent(range.to)}`,
      );
      if (!res.ok) {
        const parsed = await readJsonBody<{ error?: { message?: string } }>(res);
        setExportError(
          parsed.ok
            ? parsed.value?.error?.message ?? 'Attendance export failed'
            : 'Attendance export failed',
        );
        return;
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download =
        range.from === range.to
          ? `attendance-${range.from}.csv`
          : `attendance-${range.from}-to-${range.to}.csv`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch {
      setExportError('Attendance export failed');
    } finally {
      setExporting(false);
    }
  };

  const allSelected = rows.length > 0 && selectedUserIds.length === rows.length;
  const toggleAllRows = () =>
    setSelectedUserIds(allSelected ? [] : rows.map((row) => row.userId));
  const toggleRow = (userId: string) =>
    setSelectedUserIds((current) =>
      current.includes(userId)
        ? current.filter((id) => id !== userId)
        : [...current, userId],
    );

  return (
    <div className="space-y-6 p-6">
      <div>
        <h1 className="font-display text-2xl font-bold text-espresso">Attendance</h1>
        <p className="mt-1 text-sm text-sand-ink">
          Daily clock times, attendance status and overtime for every staff member.
        </p>
      </div>

      <Card>
        <CardContent className="flex flex-wrap items-end gap-3 p-4">
          <div>
            <Label htmlFor="attendance-date" className="font-body text-sm text-sand-ink">
              Date
            </Label>
            <Input
              id="attendance-date"
              type="date"
              value={date}
              onChange={(event) => {
                setDate(event.target.value);
                setSelectedUserIds([]);
              }}
              className="mt-1 w-44 border-mist"
            />
          </div>
          <Button
            type="button"
            variant="outline"
            className="border-mist text-espresso"
            onClick={() => setDate(todayYmd())}
          >
            <CalendarDays className="mr-2 h-4 w-4" />
            Today
          </Button>
          {canMarkHoliday && (
            <Button
              type="button"
              variant="outline"
              className="border-mist text-espresso"
              onClick={() => markHolidayMutation.mutate(date)}
              disabled={markHolidayMutation.isPending}
            >
              <CalendarPlus className="mr-2 h-4 w-4" />
              {markHolidayMutation.isPending ? 'Marking…' : 'Mark as holiday'}
            </Button>
          )}
          <p className="pb-2 text-xs text-sand-ink">
            Standard workday: 8h. Time beyond 8h is shown separately as OT.
          </p>
        </CardContent>
      </Card>

      <Card>
        <CardContent className="flex flex-wrap items-end gap-3 p-4">
          <div className="mr-auto">
            <p className="text-espresso text-sm font-semibold">My clock</p>
            <p className="text-sand-ink mt-1 text-xs">
              {selfStatusError
                ? 'Clock status could not be loaded.'
                : selfStatusLoading
                  ? 'Checking clock status…'
                  : selfStatus?.data.clockedInAt
                    ? `Clocked in at ${formatTime(selfStatus.data.clockedInAt)}${
                        selfStatus.data.needsReview ? ' - open beyond the maximum shift' : ''
                      }.`
                    : 'Not clocked in.'}
            </p>
          </div>
          {selfStatusError ? (
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                void refetchSelfStatus();
              }}
            >
              Retry
            </Button>
          ) : selfStatusLoading ? null : selfStatus?.data.clockedInAt ? (
            <Button
              type="button"
              variant="outline"
              onClick={() => clockOutMutation.mutate()}
              disabled={clockOutMutation.isPending}
            >
              <LogOut className="mr-2 h-4 w-4" />
              {clockOutMutation.isPending ? 'Clocking out…' : 'Clock out'}
            </Button>
          ) : (
            <Button
              type="button"
              className="bg-espresso text-pearl hover:bg-espresso/90"
              onClick={() => clockInMutation.mutate()}
              disabled={clockInMutation.isPending}
            >
              <LogIn className="mr-2 h-4 w-4" />
              {clockInMutation.isPending ? 'Clocking in…' : 'Clock in'}
            </Button>
          )}
          <div>
            <Label htmlFor="attendance-export-from" className="font-body text-xs text-sand-ink">
              Export from
            </Label>
            <Input
              id="attendance-export-from"
              type="date"
              value={exportFrom || date}
              onChange={(event) => {
                setExportFrom(event.target.value);
                setExportError(null);
              }}
              className="mt-1 w-40 border-mist"
            />
          </div>
          <div>
            <Label htmlFor="attendance-export-to" className="font-body text-xs text-sand-ink">
              Export to
            </Label>
            <Input
              id="attendance-export-to"
              type="date"
              value={exportTo || date}
              onChange={(event) => {
                setExportTo(event.target.value);
                setExportError(null);
              }}
              className="mt-1 w-40 border-mist"
            />
          </div>
          <Button
            type="button"
            variant="outline"
            onClick={() => {
              void handleExport();
            }}
            disabled={exporting}
          >
            <Download className="mr-2 h-4 w-4" />
            {exporting ? 'Exporting…' : 'Export CSV'}
          </Button>
          {exportError ? (
            <p className="w-full text-sm text-[#9B2226]" role="alert">
              {exportError}
            </p>
          ) : null}
        </CardContent>
      </Card>

      {!error && dayInfo && !dayInfo.isWorkingDay && !dayInfo.isHoliday && (
        <p className="rounded-lg border border-slate-200 bg-slate-50 px-4 py-2 text-sm text-slate-600">
          Weekend  -  non-working day. Nobody is marked absent.
        </p>
      )}
      {!error && dayInfo?.isHoliday && (
        <p className="rounded-lg border border-slate-200 bg-slate-50 px-4 py-2 text-sm text-slate-600">
          Holiday  -  no absences are recorded for this date.
        </p>
      )}
      {!error && dayInfo?.isFuture && (
        <p className="rounded-lg border border-sky-200 bg-sky-50 px-4 py-2 text-sm text-sky-700">
          Future date  -  absences are not recorded until the day has passed.
        </p>
      )}
      {!error && reviewCount > 0 && (
        <p className="rounded-lg border border-orange-300 bg-orange-50 px-4 py-2 text-sm text-orange-800">
          {reviewCount} staff member{reviewCount === 1 ? '' : 's'} have an open punch longer than
          the maximum shift ({Math.round((dayInfo?.maxShiftMinutes ?? 960) / 60)}h). The duration
          is capped  -  use Adjust to set the real clock-out.
        </p>
      )}

      {error ? (
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="font-display text-espresso">Attendance could not be loaded</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <p className="text-sm text-[#9B2226]">
              {error instanceof Error
                ? error.message
                : 'Attendance could not be loaded. Please try again.'}
            </p>
            <Button
              type="button"
              variant="outline"
              className="border-mist text-espresso"
              onClick={() => {
                void refetch();
              }}
            >
              Retry
            </Button>
          </CardContent>
        </Card>
      ) : isLoading || !dayInfo ? (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-6">
          {Array.from({ length: 6 }).map((_, index) => (
            <Skeleton key={index} className="h-24 w-full" />
          ))}
        </div>
      ) : (
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-6">
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-normal text-sand-ink">Present</CardTitle>
          </CardHeader>
          <CardContent>
            <p className="font-display text-3xl font-bold text-green-700">{summary.present}</p>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-normal text-sand-ink">Absent</CardTitle>
          </CardHeader>
          <CardContent>
            <p className="font-display text-3xl font-bold text-red-700">{summary.absent}</p>
            {summary.insufficient > 0 ? (
              <p className="text-xs text-orange-700">
                {summary.insufficient} insufficient hours
              </p>
            ) : null}
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-normal text-sand-ink">On Leave / Half Day</CardTitle>
          </CardHeader>
          <CardContent>
            <p className="font-display text-3xl font-bold text-amber-700">
              {summary.onLeave + summary.halfDay}
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-normal text-sand-ink">Holiday</CardTitle>
          </CardHeader>
          <CardContent>
            <p className="font-display text-3xl font-bold text-slate-600">{summary.holiday}</p>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-normal text-sand-ink">Off / Scheduled</CardTitle>
          </CardHeader>
          <CardContent>
            <p className="font-display text-3xl font-bold text-slate-600">
              {summary.off + summary.scheduled}
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-normal text-sand-ink">
              {date === todayYmd()
                ? 'Overtime Today'
                : `Overtime (${formatAttendanceDayLabel(date)})`}
            </CardTitle>
          </CardHeader>
          <CardContent>
            <p className="font-display text-3xl font-bold text-terracotta">
              {formatMinutes(summary.overtimeMinutes)}
            </p>
          </CardContent>
        </Card>
      </div>
      )}

      <ErrorBoundary>
        {canManage && selectedUserIds.length > 0 && (
          <div className="mb-3 flex flex-wrap items-end gap-3 rounded-lg border border-mist bg-linen/40 p-3">
            <p className="text-espresso mr-auto text-sm font-medium">
              {selectedUserIds.length} selected for {formatAttendanceDayLabel(date)}
            </p>
            <div>
              <Label htmlFor="bulk-attendance-status" className="font-body text-xs text-sand-ink">
                Mark as
              </Label>
              <Select
                value={bulkStatus}
                onValueChange={(value) => setBulkStatus(value as AttendanceStatusValue)}
              >
                <SelectTrigger id="bulk-attendance-status" className="mt-1 w-40">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {BULK_STATUSES.map((status) => (
                    <SelectItem key={status} value={status}>
                      {STATUS_LABEL[status]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <Button
              type="button"
              className="bg-espresso text-pearl hover:bg-espresso/90"
              disabled={bulkStatusMutation.isPending}
              onClick={() =>
                bulkStatusMutation.mutate({ userIds: selectedUserIds, status: bulkStatus })
              }
            >
              {bulkStatusMutation.isPending ? 'Applying…' : 'Apply to selected'}
            </Button>
            <Button
              type="button"
              variant="ghost"
              onClick={() => setSelectedUserIds([])}
              disabled={bulkStatusMutation.isPending}
            >
              Clear
            </Button>
          </div>
        )}
        {isLoading ? (
          <div className="space-y-2">
            {Array.from({ length: 5 }).map((_, index) => (
              <Skeleton key={index} className="h-14 w-full" />
            ))}

          </div>
        ) : error ? null : (
          <Card>
            <CardHeader>
              <CardTitle className="font-display text-espresso">All Staff Attendance</CardTitle>
            </CardHeader>
            <CardContent className="p-0">
              <Table>
                <TableHeader>
                  <TableRow className="bg-linen/40">
                    {canManage && (
                      <TableHead className="w-8">
                        <input
                          type="checkbox"
                          aria-label="Select all staff for bulk status"
                          checked={allSelected}
                          onChange={toggleAllRows}
                          className="h-4 w-4 accent-espresso"
                        />
                      </TableHead>
                    )}
                    <TableHead className="text-espresso">Staff</TableHead>
                    <TableHead className="text-espresso">Role</TableHead>
                    <TableHead className="text-espresso">Status</TableHead>
                    <TableHead className="text-espresso">Clock In</TableHead>
                    <TableHead className="text-espresso">Clock Out</TableHead>
                    <TableHead className="text-espresso">Punches</TableHead>
                    <TableHead className="text-right text-espresso">Worked</TableHead>
                    <TableHead className="text-right text-espresso">OT</TableHead>
                    <TableHead className="text-right text-espresso">Actions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {rows.length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={canManage ? 10 : 9} className="py-10 text-center text-sand-ink">
                        No active staff found.
                      </TableCell>
                    </TableRow>
                  ) : (
                    rows.map((row) => {
                      const hasOpenPunch = row.records.some((record) => record.isOpen);
                      return (
                        <TableRow key={row.userId} className="hover:bg-linen/20">
                          {canManage && (
                            <TableCell>
                              <input
                                type="checkbox"
                                aria-label={`Select ${row.fullName ?? staffDisplayName(row.email)} for bulk status`}
                                checked={selectedUserIds.includes(row.userId)}
                                onChange={() => toggleRow(row.userId)}
                                className="h-4 w-4 accent-espresso"
                              />
                            </TableCell>
                          )}
                          <TableCell className="max-w-[240px]">
                            <p
                              className="truncate font-medium text-espresso"
                              title={row.fullName ?? staffDisplayName(row.email)}
                            >
                              {row.fullName ?? staffDisplayName(row.email)}
                            </p>
                            <p className="truncate text-xs text-sand-ink" title={row.email}>
                              {row.email}
                            </p>
                          </TableCell>
                          <TableCell>
                            <Badge variant="secondary" className="text-xs">
                              {roleLabel(row.role)}
                            </Badge>
                          </TableCell>
                          <TableCell>
                            <Badge className={`text-xs ${STATUS_CLASS[row.status]}`}>
                              {STATUS_LABEL[row.status]}
                            </Badge>
                            {hasOpenPunch && (
                              <Badge className="ml-1 border border-amber-200 bg-amber-50 text-xs text-amber-700">
                                Active
                              </Badge>
                            )}
                            {row.needsReview && (
                              <Badge className="ml-1 border border-orange-300 bg-orange-100 text-xs text-orange-800">
                                Needs review
                              </Badge>
                            )}
                          </TableCell>
                          <TableCell className="font-mono text-sm">
                            {row.clockInAt ? formatTime(row.clockInAt) : '-'}
                          </TableCell>
                          <TableCell className="font-mono text-sm">
                            {row.clockOutAt ? formatTime(row.clockOutAt) : '-'}
                          </TableCell>
                          <TableCell>
                            {row.records.length > 0 ? (
                              <Button
                                variant="ghost"
                                size="sm"
                                className="h-auto px-1.5 py-0.5 font-mono text-xs text-espresso"
                                onClick={() => setPunchesRow(row)}
                                title="Show every punch for this day"
                              >
                                {row.records.length}
                                {row.records.length > 1 ? ' punches' : ' punch'}
                              </Button>
                            ) : (
                              <span className="text-xs text-sand-ink">-</span>
                            )}
                          </TableCell>
                          <TableCell className="text-right font-mono text-sm">
                            <p>{row.totalMinutes > 0 ? formatMinutes(row.totalMinutes) : '-'}</p>
                            {row.hoursAdjusted ? (
                              <p className="text-[10px] font-body text-sand-ink">
                                by {STATUS_LABEL[row.status]}
                              </p>
                            ) : null}
                          </TableCell>
                          <TableCell
                            className={`text-right font-mono text-sm ${
                              row.overtimeMinutes > 0 ? 'font-semibold text-terracotta' : 'text-sand-ink'
                            }`}
                          >
                            {row.overtimeMinutes > 0
                              ? `+${formatMinutes(row.overtimeMinutes)}`
                              : '-'}
                          </TableCell>
                          <TableCell className="text-right">
                            {canManage ? (
                              <div className="flex justify-end gap-1">
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  className="text-espresso"
                                  onClick={() => setAdjustRow(row)}
                                >
                                  <Pencil className="mr-1 h-3.5 w-3.5" />
                                  Adjust
                                </Button>
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  className="text-espresso"
                                  onClick={() => setStatusRow(row)}
                                >
                                  <Settings2 className="mr-1 h-3.5 w-3.5" />
                                  Status
                                </Button>
                              </div>
                            ) : (
                              <span className="text-xs text-sand-ink">-</span>
                            )}
                          </TableCell>
                        </TableRow>
                      );
                    })
                  )}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        )}
      </ErrorBoundary>

      <Dialog open={punchesRow !== null} onOpenChange={(open) => !open && setPunchesRow(null)}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle className="font-display">Punches for the day</DialogTitle>
            <DialogDescription>
              {punchesRow
                ? `${punchesRow.fullName ?? staffDisplayName(punchesRow.email)} on ${formatAttendanceDayLabel(date)}. The table shows the earliest clock-in and latest clock-out; every interval and the gaps between them are listed here.`
                : ''}
            </DialogDescription>
          </DialogHeader>
          {punchesSummary ? (
            <div className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-center">
                <div className="rounded-lg border border-mist p-3">
                  <p className="text-xs uppercase tracking-wide text-sand-ink">Punches</p>
                  <p className="font-display text-xl text-espresso">{punchesSummary.count}</p>
                </div>
                <div className="rounded-lg border border-mist p-3">
                  <p className="text-xs uppercase tracking-wide text-sand-ink">Worked</p>
                  <p className="font-display text-xl text-espresso">
                    {formatMinutes(punchesSummary.workedMinutes)}
                  </p>
                </div>
                <div className="rounded-lg border border-mist p-3">
                  <p className="text-xs uppercase tracking-wide text-sand-ink">Gaps</p>
                  <p className="font-display text-xl text-espresso">
                    {formatMinutes(punchesSummary.gapMinutes)}
                  </p>
                </div>
              </div>

              <div className="rounded-lg border border-mist">
                <Table>
                  <TableHeader>
                    <TableRow className="bg-linen/40">
                      <TableHead className="text-espresso">Clock In</TableHead>
                      <TableHead className="text-espresso">Clock Out</TableHead>
                      <TableHead className="text-right text-espresso">Duration</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {punchesSummary.intervals.map((punch) => (
                      <TableRow key={punch.id}>
                        <TableCell className="font-mono text-sm">
                          {formatTime(punch.startAt)}
                        </TableCell>
                        <TableCell className="font-mono text-sm">
                          {punch.isOpen ? 'Active' : formatTime(punch.endAt)}
                        </TableCell>
                        <TableCell className="text-right font-mono text-sm">
                          {formatMinutes(punch.minutes)}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>

              {punchesSummary.hasMultiple ? (
                <p className="text-xs text-sand-ink">
                  First-to-last span: {formatMinutes(punchesSummary.spanMinutes)}. The difference
                  of {formatMinutes(punchesSummary.gapMinutes)} is time between punches, not
                  worked time.
                </p>
              ) : null}
            </div>
          ) : null}
        </DialogContent>
      </Dialog>

      <AttendanceAdjustDialog
        open={adjustRow !== null}
        onOpenChange={(open) => {
          if (!open) setAdjustRow(null);
        }}
        row={adjustRow}
        date={date}
        onSaved={invalidate}
      />

      {canManage && calendarData ? (
        <AttendanceCalendarCard calendar={calendarData.data} onSaved={invalidate} />
      ) : canManage && calendarError ? (
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="font-display text-espresso">
              Attendance calendar could not be loaded
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <p className="text-sm text-[#9B2226]">
              {calendarError instanceof Error
                ? calendarError.message
                : 'The calendar settings request failed. The editor is hidden until they load.'}
            </p>
            <Button
              type="button"
              variant="outline"
              className="border-mist text-espresso"
              onClick={() => {
                void refetchCalendar();
              }}
              disabled={calendarLoading}
            >
              Retry
            </Button>
          </CardContent>
        </Card>
      ) : null}

      <AttendanceStatusDialog
        open={statusRow !== null}
        onOpenChange={(open) => {
          if (!open) setStatusRow(null);
        }}
        row={statusRow}
        date={date}
        onSaved={invalidate}
      />
    </div>
  );
}

const WEEKDAY_LABELS: { value: number; label: string }[] = [
  { value: 1, label: 'Mon' },
  { value: 2, label: 'Tue' },
  { value: 3, label: 'Wed' },
  { value: 4, label: 'Thu' },
  { value: 5, label: 'Fri' },
  { value: 6, label: 'Sat' },
  { value: 7, label: 'Sun' },
];

/**
 * Tenant attendance calendar (ARGUS #348): the working week and holiday list
 * that the daily table, the monthly report/CSV and the payslip all share.
 */
function AttendanceCalendarCard({
  calendar,
  onSaved,
}: {
  calendar: AttendanceCalendarSettings;
  onSaved: () => void;
}) {
  const [workingDays, setWorkingDays] = useState<number[]>(calendar.workingDays);
  const [holidaysText, setHolidaysText] = useState(calendar.holidays.join('\n'));
  const [fullDayMinutes, setFullDayMinutes] = useState(String(calendar.fullDayMinutes));
  const [halfDayMinutes, setHalfDayMinutes] = useState(String(calendar.halfDayMinutes));
  const [maxShiftMinutes, setMaxShiftMinutes] = useState(String(calendar.maxShiftMinutes));
  const [error, setError] = useState<string | null>(null);

  const mutation = useMutation({
    mutationFn: async () => {
      const holidays = holidaysText
        .split(/[\s,]+/)
        .map((value) => value.trim())
        .filter(Boolean);
      const res = await fetch('/api/store/timeclock/settings', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          workingDays,
          holidays,
          fullDayMinutes: Number(fullDayMinutes),
          halfDayMinutes: Number(halfDayMinutes),
          maxShiftMinutes: Number(maxShiftMinutes),
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.error?.message ?? 'Failed to save the attendance calendar');
      }
      return json.data as AttendanceCalendarSettings;
    },
    onSuccess: () => {
      toast.success('Attendance calendar saved');
      setError(null);
      onSaved();
    },
    onError: (err: Error) => setError(err.message),
  });

  const toggleDay = (day: number) => {
    setWorkingDays((prev) =>
      prev.includes(day)
        ? prev.filter((value) => value !== day)
        : [...prev, day].sort((a, b) => a - b),
    );
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="font-display text-espresso">Attendance calendar</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <p className="text-sm text-sand-ink">
          Working days decide who is marked absent. Weekends and holidays are never absent, and
          future days are only scheduled  -  the daily view, monthly report, CSV and payslip all use
          this calendar.
        </p>

        <div className="flex flex-wrap gap-4">
          {WEEKDAY_LABELS.map(({ value, label }) => (
            <label key={value} className="flex items-center gap-2 text-sm text-espresso">
              <input
                type="checkbox"
                checked={workingDays.includes(value)}
                onChange={() => toggleDay(value)}
                className="h-4 w-4 accent-espresso"
              />
              {label}
            </label>
          ))}
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="attendance-full-day">Full day (hours)</Label>
            <Input
              id="attendance-full-day"
              type="number"
              min={1}
              max={24}
              step={0.5}
              value={fullDayMinutes === '' ? '' : Number(fullDayMinutes) / 60}
              onChange={(event) => {
                const hours = Number.parseFloat(event.target.value);
                setFullDayMinutes(Number.isFinite(hours) ? String(Math.round(hours * 60)) : '');
              }}
              className="w-32 border-mist"
            />
            <p className="text-xs text-sand-ink">
              Worked hours needed for a full Present day (default 8h).
            </p>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="attendance-half-day">Half day (hours)</Label>
            <Input
              id="attendance-half-day"
              type="number"
              min={0.5}
              max={23}
              step={0.5}
              value={halfDayMinutes === '' ? '' : Number(halfDayMinutes) / 60}
              onChange={(event) => {
                const hours = Number.parseFloat(event.target.value);
                setHalfDayMinutes(Number.isFinite(hours) ? String(Math.round(hours * 60)) : '');
              }}
              className="w-32 border-mist"
            />
            <p className="text-xs text-sand-ink">
              Below this a punched day reads “Insufficient hours” (default 4h).
            </p>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="attendance-max-shift">Maximum shift (hours)</Label>
            <Input
              id="attendance-max-shift"
              type="number"
              min={1}
              max={24}
              step={0.5}
              value={maxShiftMinutes === '' ? '' : Number(maxShiftMinutes) / 60}
              onChange={(event) => {
                const hours = Number.parseFloat(event.target.value);
                setMaxShiftMinutes(Number.isFinite(hours) ? String(Math.round(hours * 60)) : '');
              }}
              className="w-32 border-mist"
            />
            <p className="text-xs text-sand-ink">
              A forgotten clock-out is capped here and flagged for review (default 16h).
            </p>
          </div>
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="attendance-holidays">Holidays (one YYYY-MM-DD per line)</Label>
          <textarea
            id="attendance-holidays"
            value={holidaysText}
            onChange={(event) => setHolidaysText(event.target.value)}
            rows={4}
            placeholder={'2026-12-25\n2027-01-01'}
            className="w-full rounded-md border border-mist bg-white px-3 py-2 font-mono text-xs text-espresso focus:outline-none focus:ring-2 focus:ring-terracotta/40"
          />
          <p className="text-xs text-sand-ink">
            Holidays are non-working days for everyone; explicit Leave/Half Day statuses still win.
          </p>
        </div>

        {error ? <p className="text-sm text-[#9B2226]">{error}</p> : null}

        <div className="flex items-center gap-2">
          <Button
            type="button"
            onClick={() => mutation.mutate()}
            disabled={mutation.isPending || workingDays.length === 0}
            className="bg-espresso font-body text-pearl hover:bg-espresso/90"
          >
            {mutation.isPending ? 'Saving…' : 'Save calendar'}
          </Button>
          {workingDays.length === 0 ? (
            <span className="text-xs text-[#9B2226]">Select at least one working day.</span>
          ) : null}
        </div>
      </CardContent>
    </Card>
  );
}
