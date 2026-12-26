/**
 * ARGUS #208 - interpret the stock-take count input.
 *
 * A blank input means "not counted" (`null`), so clearing a mistakenly entered
 * count removes it from progress and from the stored discrepancy. A negative
 * or non-integer entry is an explicit error, not a silent no-op: the caller
 * shows the message and leaves the stored count untouched.
 *
 * Pure so the session UI and the API validation describe the same rule.
 */

export type StockTakeCountInputResult =
  | { kind: 'clear' }
  | { kind: 'set'; value: number }
  | { kind: 'invalid'; message: string };

export const STOCK_TAKE_COUNT_NEGATIVE_MESSAGE = 'Counted quantity cannot be negative';
export const STOCK_TAKE_COUNT_WHOLE_MESSAGE =
  'Counted quantity must be a number with up to 4 decimal places';

function isValidCountPrecision(value: number): boolean {
  return (
    Number.isFinite(value) &&
    Math.abs(value * 10000 - Math.round(value * 10000)) < 1e-7
  );
}

export function parseStockTakeCountInput(
  raw: string | number | null | undefined,
): StockTakeCountInputResult {
  if (raw === null || raw === undefined) return { kind: 'clear' };

  if (typeof raw === 'number') {
    if (raw < 0) return { kind: 'invalid', message: STOCK_TAKE_COUNT_NEGATIVE_MESSAGE };
    if (!isValidCountPrecision(raw)) {
      return { kind: 'invalid', message: STOCK_TAKE_COUNT_WHOLE_MESSAGE };
    }
    return { kind: 'set', value: raw };
  }

  const trimmed = raw.trim();
  if (trimmed === '') return { kind: 'clear' };

  if (!/^[+-]?\d+(\.\d{1,4})?$/.test(trimmed)) {
    return { kind: 'invalid', message: STOCK_TAKE_COUNT_WHOLE_MESSAGE };
  }

  const value = Number(trimmed);
  if (!Number.isFinite(value)) {
    return { kind: 'invalid', message: STOCK_TAKE_COUNT_WHOLE_MESSAGE };
  }
  if (value < 0) return { kind: 'invalid', message: STOCK_TAKE_COUNT_NEGATIVE_MESSAGE };
  return { kind: 'set', value };
}
