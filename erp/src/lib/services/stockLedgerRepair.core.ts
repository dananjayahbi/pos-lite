/**
 * Pure planning for chain-break repair (ARGUS #198 follow-up).
 *
 * A chain break means a movement starts at a quantity the previous movement
 * did not end at, so some stock has no row explaining where it came from. The
 * ledger stays append-only: instead of rewriting the break row, we insert one
 * explicit `DATA_ERROR` row immediately before it with
 * `quantityBefore = expectedBefore`, `quantityDelta = gap` and
 * `quantityAfter = actualBefore`.
 *
 * The insert needs a timestamp strictly between the previous row and the break
 * row. If both share the same millisecond there is no safe slot, so the break
 * is left for manual review rather than reordering existing rows.
 */

import {
  sortLedgerMovements,
  type LedgerMovementInput,
  type StockLedgerVariantAudit,
} from './stockLedgerAudit.core';

export interface ChainBridgePlan {
  variantId: string;
  /** The row whose `quantityBefore` is currently wrong. */
  breakMovementId: string;
  /** The row the synthetic bridge is inserted before (same as break). */
  previousMovementId: string;
  /** ISO timestamp for the synthetic row. */
  createdAt: string;
  quantityBefore: number;
  quantityDelta: number;
  quantityAfter: number;
  /** `actualBefore - expectedBefore`; positive means stock appeared. */
  gap: number;
}

function timeValue(value: Date | string): number {
  const time = value instanceof Date ? value.getTime() : Date.parse(value);
  return Number.isFinite(time) ? time : 0;
}

/**
 * Build one insert plan per bridgeable chain break. Returns an empty list when
 * there is no timestamp room or the movement snapshot does not match the audit.
 */
export function planChainBridges(
  audit: StockLedgerVariantAudit,
  movements: readonly LedgerMovementInput[],
): ChainBridgePlan[] {
  if (audit.chainBreaks.length === 0) return [];

  const sorted = sortLedgerMovements(movements);
  const indexById = new Map(sorted.map((movement, index) => [movement.id, index]));
  const plans: ChainBridgePlan[] = [];

  for (const chainBreak of audit.chainBreaks) {
    const index = indexById.get(chainBreak.movementId);
    if (index === undefined || index === 0) continue;

    const previous = sorted[index - 1]!;
    const current = sorted[index]!;
    const previousTime = timeValue(previous.createdAt);
    const breakTime = timeValue(current.createdAt);
    const insertTime = breakTime - 1;

    // Existing rows are immutable, so a same-millisecond pair has no slot for
    // an ordering-safe insert. Leave it for a human.
    if (!Number.isFinite(insertTime) || insertTime <= previousTime) continue;

    plans.push({
      variantId: chainBreak.variantId,
      breakMovementId: chainBreak.movementId,
      previousMovementId: previous.id,
      createdAt: new Date(insertTime).toISOString(),
      quantityBefore: chainBreak.expectedBefore,
      quantityDelta: chainBreak.gap,
      quantityAfter: chainBreak.actualBefore,
      gap: chainBreak.gap,
    });
  }

  return plans;
}
