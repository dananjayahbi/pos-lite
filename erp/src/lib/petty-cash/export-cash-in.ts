/**
 * ARGUS #412 - the petty-cash audit CSV needs individual cash-in rows, not just
 * the aggregate "Cash In (Top-ups)" line. Kept pure so the section can be
 * tested without a database or a route.
 */
import { neutralizeCsvFormula, toCsv, type CsvColumn } from '@/lib/export';

/**
 * ARGUS #1250: the audit CSV printed UTC ISO days. Export dates are calendar
 * days in the store's zone (Asia/Colombo), rendered day-first like the app.
 */
const EXPORT_TIME_ZONE = 'Asia/Colombo';
const SHORT_MONTHS = [
  'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
  'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
] as const;

export function formatPettyCashExportDate(value: string | Date): string {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) {
    return typeof value === 'string' ? value.slice(0, 10) : '';
  }
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: EXPORT_TIME_ZONE,
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  }).formatToParts(date);
  const part = (type: 'day' | 'month' | 'year') =>
    parts.find((entry) => entry.type === type)?.value ?? '';
  const monthName = SHORT_MONTHS[Number(part('month')) - 1] ?? part('month');
  return `${part('day')} ${monthName} ${part('year')}`;
}

export interface PettyCashCashInRow {
  entryDate: string;
  source: string;
  description: string;
  amount: number;
  recordedByEmail: string | null;
}

function safeText(value: string): string {
  return String(neutralizeCsvFormula(value) ?? '');
}

export function buildPettyCashCashInCsv(rows: readonly PettyCashCashInRow[]): string {
  const columns: CsvColumn<PettyCashCashInRow>[] = [
    { header: 'Date', value: (row) => formatPettyCashExportDate(row.entryDate) },
    { header: 'Source', value: (row) => safeText(row.source) },
    { header: 'Note', value: (row) => safeText(row.description) },
    { header: 'Recorded By', value: (row) => safeText(row.recordedByEmail ?? '') },
    { header: 'Amount', value: (row) => row.amount.toFixed(2) },
  ];
  return toCsv(columns, [...rows]);
}
