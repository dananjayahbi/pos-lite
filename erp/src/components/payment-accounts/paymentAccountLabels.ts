import type { LedgerEntrySource, PaymentAccountType } from './paymentAccountTypes';

/** Human labels for the six account types. */
export const ACCOUNT_TYPE_LABELS: Record<PaymentAccountType, string> = {
  CASH: 'Cash',
  BANK: 'Bank',
  PAYMENT_GATEWAY: 'Payment Gateway',
  COURIER: 'Courier',
  WALLET: 'Wallet',
  CREDIT_CARD: 'Credit Card',
};

/** Human labels for every ledger source. */
export const ENTRY_SOURCE_LABELS: Record<LedgerEntrySource, string> = {
  OPENING_BALANCE: 'Opening Balance',
  SALE: 'Sale',
  SALE_REFUND: 'Sale Refund',
  SALE_VOID: 'Sale Void / Reversal',
  PURCHASE_ORDER_PAYMENT: 'Purchase Order Payment',
  EXPENSE: 'Expense',
  DEPOSIT: 'Deposit',
  WITHDRAWAL: 'Withdrawal',
  FUND_TRANSFER: 'Fund Transfer',
  ADJUSTMENT: 'Adjustment',
  CLOSING_TRANSFER: 'Closing Transfer',
  PAYHERE_ORDER_PAYMENT: 'PayHere Order Payment',
  COURIER_COD_SETTLEMENT: 'Courier COD Settlement',
};

/** `yyyy-mm-dd` in the viewer's local timezone — what `<Input type="date">` wants. */
export function todayIso(): string {
  const now = new Date();
  const offsetMs = now.getTimezoneOffset() * 60_000;
  return new Date(now.getTime() - offsetMs).toISOString().slice(0, 10);
}

/**
 * ARGUS #1258 - money movements cannot be dated in the future. Compares the
 * picked ISO day with the browser's today so the form rejects it before saving;
 * the API enforces the same rule against the store's Colombo day.
 */
export function isFutureEntryDate(value: string): boolean {
  if (!value) return false;
  return value > todayIso();
}

export function formatEntryDate(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '-';
  return date.toLocaleDateString('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

/**
 * Recorded time for a ledger row (ARGUS #433). The entry date may be a
 * date-only manual entry, so same-day rows were visually indistinguishable.
 * The creation timestamp orders them and is shown next to the entry date.
 */
export function formatEntryTime(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleTimeString('en-GB', {
    hour: '2-digit',
    minute: '2-digit',
  });
}

/** Money as a plain number, or `null` when the string is not numeric. */
export function parseMoney(value: string | number | null | undefined): number | null {
  if (value === null || value === undefined) return null;
  const num = typeof value === 'number' ? value : Number.parseFloat(value);
  return Number.isFinite(num) ? num : null;
}

function isIsoDay(value: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return false;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const date = new Date(year, month - 1, day);
  return (
    date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day
  );
}

/**
 * ARGUS #1259 - the Account Book sent reversed or malformed date filters to the
 * API, which read them as an empty (reversed) or all-time (malformed) book.
 * Returns an inline message, or `null` when the range is usable.
 */
export function validateBookDateRange(dateFrom: string, dateTo: string): string | null {
  const from = dateFrom.trim();
  const to = dateTo.trim();
  if (from !== '' && !isIsoDay(from)) return 'Enter a valid From date.';
  if (to !== '' && !isIsoDay(to)) return 'Enter a valid To date.';
  if (from !== '' && to !== '' && from > to) {
    return 'From date must be on or before the To date.';
  }
  return null;
}
