/**
 * Quantity helpers for the storefront. Mirrors the ERP's unit-aware rules:
 * whole-unit variants accept integers only, decimal units (kg, L) accept up
 * to four decimal places.
 */

export const QUANTITY_SCALE = 4;
export const MAX_QUANTITY = 1_000_000;

export function roundQuantity(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.round((value + Number.EPSILON) * 10 ** QUANTITY_SCALE) / 10 ** QUANTITY_SCALE;
}

export function hasSupportedQuantityPrecision(value: number): boolean {
  if (!Number.isFinite(value)) return false;
  return Math.abs(value - roundQuantity(value)) < 1e-9;
}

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

export function formatQuantity(value: number): string {
  const rounded = roundQuantity(value);
  return rounded
    .toFixed(QUANTITY_SCALE)
    .replace(/\.?0+$/, '');
}

export function formatQuantityWithUnit(
  value: number,
  unitShortLabel?: string | null,
): string {
  const label = unitShortLabel?.trim();
  const formatted = formatQuantity(value);
  return label ? `${formatted} ${label}` : formatted;
}
