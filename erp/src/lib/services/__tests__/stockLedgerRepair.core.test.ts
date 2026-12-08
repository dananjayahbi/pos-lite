import { describe, expect, it } from 'vitest';

import {
  auditStockLedgerVariant,
  type LedgerMovementInput,
} from '@/lib/services/stockLedgerAudit.core';
import { planChainBridges } from '@/lib/services/stockLedgerRepair.core';

function movement(
  id: string,
  createdAt: string,
  quantityBefore: number,
  quantityDelta: number,
  quantityAfter: number,
): LedgerMovementInput {
  return {
    id,
    variantId: 'v1',
    reason: 'DATA_ERROR',
    quantityBefore,
    quantityDelta,
    quantityAfter,
    createdAt,
  };
}

function audit(movements: LedgerMovementInput[], currentQuantity: number) {
  return auditStockLedgerVariant({
    variantId: 'v1',
    sku: 'SKU-1',
    productName: 'Test product',
    currentQuantity,
    movements,
  });
}

describe('planChainBridges', () => {
  it('plans one synthetic row that fills the gap before the break', () => {
    const movements = [
      movement('a', '2026-01-01T00:00:00.000Z', 0, 8, 8),
      movement('b', '2026-01-02T00:00:00.000Z', 50, 42, 92),
    ];

    const plans = planChainBridges(audit(movements, 92), movements);

    expect(plans).toEqual([
      {
        variantId: 'v1',
        breakMovementId: 'b',
        previousMovementId: 'a',
        createdAt: '2026-01-01T23:59:59.999Z',
        quantityBefore: 8,
        quantityDelta: 42,
        quantityAfter: 50,
        gap: 42,
      },
    ]);
  });

  it('supports a negative gap when stock disappeared without a row', () => {
    const movements = [
      movement('a', '2026-01-01T00:00:00.000Z', 0, 20, 20),
      movement('b', '2026-01-02T00:00:00.000Z', 12, -1, 11),
    ];

    const plans = planChainBridges(audit(movements, 11), movements);

    expect(plans[0]).toMatchObject({
      quantityBefore: 20,
      quantityDelta: -8,
      quantityAfter: 12,
      gap: -8,
    });
  });

  it('leaves same-millisecond rows for manual review', () => {
    const sameTime = '2026-01-01T00:00:00.000Z';
    const movements = [
      movement('a', sameTime, 0, 8, 8),
      movement('b', sameTime, 50, 42, 92),
    ];

    expect(planChainBridges(audit(movements, 92), movements)).toEqual([]);
  });

  it('returns nothing when the chain is already consistent', () => {
    const movements = [
      movement('a', '2026-01-01T00:00:00.000Z', 0, 8, 8),
      movement('b', '2026-01-02T00:00:00.000Z', 8, 42, 50),
    ];

    expect(planChainBridges(audit(movements, 50), movements)).toEqual([]);
  });
});
