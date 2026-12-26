import { ApiError } from '@/lib/api/errors';
import { getPackagingUnitShortLabel } from '@/lib/constants/packaging';
import { packagingItemHasStock } from '@/lib/services/packaging.core';

/**
 * ARGUS #280 — packaging stock may only move through the adjustment path.
 *
 * A PATCH edit used to accept `quantityOnHand` directly (no reason/note in the
 * audit), and DELETE soft-hid an item while it still held stock, leaving those
 * units unaccounted. Stock is now adjusted only by `adjustPackagingStock`, and
 * deletion is refused until the item is empty.
 */

/** True when an update payload tries to set stock directly. */
export function packagingUpdateTouchesStock(payload: unknown): boolean {
  return (
    !!payload &&
    typeof payload === 'object' &&
    Object.prototype.hasOwnProperty.call(payload, 'quantityOnHand')
  );
}

export interface PackagingDeleteGuardInput {
  quantityOnHand: number;
  /** Unit key, used only to make the message actionable. */
  unit?: string | undefined;
  /** Resolved tenant short label for the unit, when available. */
  unitShortLabel?: string | undefined;
}

export function assertPackagingItemDeletable(input: PackagingDeleteGuardInput): void {
  if (!packagingItemHasStock(input.quantityOnHand)) return;

  const suffix = input.unit
    ? input.unitShortLabel?.trim() ||
      getPackagingUnitShortLabel(input.unit)
    : '';
  throw new ApiError(
    409,
    'PACKAGING_HAS_STOCK',
    `This packaging item still has ${formatQuantity(input.quantityOnHand)}${suffix ? ` ${suffix}` : ''} on hand. Adjust the stock to zero (write-off) before deleting it.`,
  );
}

export interface PackagingUnitChangeGuardInput {
  quantityOnHand: number;
  /** Unit currently stored on the item. */
  currentUnit: string;
  /** Requested unit; `undefined` means the payload did not touch it. */
  nextUnit?: string | undefined;
  currentUnitShortLabel?: string | undefined;
  nextUnitShortLabel?: string | undefined;
}

/**
 * ARGUS #1195 — changing the unit of an item that still holds stock silently
 * reinterprets every unit on hand (10 "pieces" becoming 10 "rolls"). The unit
 * is therefore locked until the stock is adjusted to zero, the same rule raw
 * materials apply. A no-op update (`nextUnit` absent or unchanged) is fine.
 */
export function assertPackagingUnitChangeable(input: PackagingUnitChangeGuardInput): void {
  if (input.nextUnit === undefined || input.nextUnit === input.currentUnit) return;
  if (!packagingItemHasStock(input.quantityOnHand)) return;

  const from =
    input.currentUnitShortLabel?.trim() ||
    getPackagingUnitShortLabel(input.currentUnit) ||
    input.currentUnit;
  const to =
    input.nextUnitShortLabel?.trim() ||
    getPackagingUnitShortLabel(input.nextUnit) ||
    input.nextUnit;
  throw new ApiError(
    409,
    'PACKAGING_UNIT_LOCKED',
    `This packaging item still has ${formatQuantity(input.quantityOnHand)} ${from} on hand. Adjust the stock to zero before changing its unit from ${from} to ${to}.`,
  );
}

/** Trim trailing zeros so messages read "10" and "2.5", not "10.000". */
function formatQuantity(value: number): string {
  return Number.isInteger(value) ? String(value) : String(Number(value.toFixed(3)));
}
