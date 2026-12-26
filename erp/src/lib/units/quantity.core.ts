import Decimal from 'decimal.js';

/**
 * Product-variant quantities (stock, sales, returns, purchasing, stock takes)
 * are stored as Decimal-backed floats and rounded to four decimal places so
 * weight/volume products (kg, L) can be sold in fractions without float drift.
 */
export const QUANTITY_SCALE = 4;
export const QUANTITY_ROUNDING = Decimal.ROUND_HALF_UP;
export const MAX_QUANTITY = 1_000_000;

type QuantityValue = number | string | { toString(): string };

export function toQuantityDecimal(value: QuantityValue): Decimal {
  const parsed = new Decimal(value.toString());
  if (!parsed.isFinite()) {
    throw new Error('Quantity must be a finite number');
  }
  return parsed;
}

/** Round a quantity to the shared four-decimal scale and return a number. */
export function roundQuantity(value: QuantityValue): number {
  return toQuantityDecimal(value)
    .toDecimalPlaces(QUANTITY_SCALE, QUANTITY_ROUNDING)
    .toNumber();
}

/** True when the number has no more than the supported four decimal places. */
export function hasSupportedQuantityPrecision(value: number): boolean {
  if (!Number.isFinite(value)) return false;
  return toQuantityDecimal(value)
    .toDecimalPlaces(QUANTITY_SCALE, QUANTITY_ROUNDING)
    .equals(toQuantityDecimal(value));
}

/**
 * Validate a quantity against the unit's allowDecimal flag.
 * Whole-unit units accept integers only; kg/L style units accept up to four
 * decimal places.
 */
export function isValidQuantityForUnit(
  value: number,
  allowDecimal: boolean,
  options: { positive?: boolean } = {},
): boolean {
  if (!Number.isFinite(value)) return false;
  if (options.positive ? value <= 0 : value < 0) return false;
  if (value > MAX_QUANTITY) return false;
  if (!allowDecimal) return Number.isInteger(value);
  return hasSupportedQuantityPrecision(value);
}

export function quantityValidationMessage(
  allowDecimal: boolean,
  label = 'Quantity',
): string {
  return allowDecimal
    ? `${label} must be greater than 0 with up to ${QUANTITY_SCALE} decimal places.`
    : `${label} must be a whole number greater than 0 for this unit.`;
}

/** Add a signed delta using Decimal arithmetic and refuse a negative result. */
export function applyQuantityDelta(
  currentQuantity: QuantityValue,
  delta: QuantityValue,
): number {
  const roundedDelta = toQuantityDecimal(delta).toDecimalPlaces(
    QUANTITY_SCALE,
    QUANTITY_ROUNDING,
  );
  const next = toQuantityDecimal(currentQuantity)
    .plus(roundedDelta)
    .toDecimalPlaces(QUANTITY_SCALE, QUANTITY_ROUNDING);
  if (next.isNegative() && !next.isZero()) {
    throw new Error(
      `Insufficient stock: attempting to reduce by ${roundedDelta
        .abs()
        .toFixed(QUANTITY_SCALE)} but only ${toQuantityDecimal(currentQuantity).toFixed(
        QUANTITY_SCALE,
      )} available`,
    );
  }
  return next.toNumber();
}

export function isQuantitySufficient(
  available: QuantityValue,
  required: QuantityValue,
): boolean {
  return toQuantityDecimal(available).greaterThanOrEqualTo(toQuantityDecimal(required));
}

/** Compact display number without trailing zeros (20.0000 -> "20", 2.5000 -> "2.5"). */
export function formatQuantity(value: QuantityValue): string {
  const rounded = toQuantityDecimal(value).toDecimalPlaces(
    QUANTITY_SCALE,
    QUANTITY_ROUNDING,
  );
  const fixed = rounded.toFixed(QUANTITY_SCALE, QUANTITY_ROUNDING);
  return fixed.replace(/\.?0+$/, '');
}

export function formatQuantityWithUnit(
  value: QuantityValue,
  unitShortLabel?: string | null,
): string {
  const label = unitShortLabel?.trim();
  return label ? `${formatQuantity(value)} ${label}` : formatQuantity(value);
}
