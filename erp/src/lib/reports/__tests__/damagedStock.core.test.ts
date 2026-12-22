import { describe, expect, it } from 'vitest';

import { buildDamagedStockReport } from '@/lib/reports/damagedStock.core';

const baseLine = {
  id: 'rl-1',
  quantity: 2,
  variantId: 'v-1',
  originalSaleLine: { costPriceSnapshot: '60.00' },
  variant: {
    sku: 'SKU-1',
    form: 'OIL',
    packSize: '100ml',
    costPrice: '999.00',
    product: { name: 'Herbal Oil' },
  },
  return: {
    id: 'abcdef1234567890',
    originalSaleId: '12345678abcdefgh',
    reason: 'Damaged bottle',
    refundMethod: 'CASH',
    createdAt: '2026-12-22T10:00:00.000Z',
  },
};

describe('buildDamagedStockReport', () => {
  it('values damaged lines from the sale cost snapshot, falling back to current cost', () => {
    const report = buildDamagedStockReport([
      baseLine,
      {
        ...baseLine,
        id: 'rl-2',
        quantity: 1,
        originalSaleLine: { costPriceSnapshot: null },
        variant: {
          ...baseLine.variant,
          sku: 'SKU-2',
          costPrice: '75.50',
          product: { name: 'Herbal Balm' },
        },
        return: {
          ...baseLine.return,
          id: 'zzzzzzzz12345678',
          originalSaleId: 'yyyyyyyy12345678',
          createdAt: '2026-12-22T11:00:00.000Z',
        },
      },
    ]);

    expect(report.totals).toEqual({ items: 2, quantity: 3, value: '195.50' });
    expect(report.rows[0]).toMatchObject({
      id: 'rl-2',
      returnRef: 'ZZZZZZZZ',
      originalSaleRef: 'YYYYYYYY',
      productName: 'Herbal Balm',
      variantLabel: 'OIL / 100ml',
      sku: 'SKU-2',
      quantity: 1,
      unitCost: '75.50',
      totalValue: '75.50',
    });
    expect(report.rows[1]).toMatchObject({
      id: 'rl-1',
      returnRef: 'ABCDEF12',
      unitCost: '60.00',
      totalValue: '120.00',
    });
  });

  it('returns zero totals for no damaged lines', () => {
    expect(buildDamagedStockReport([])).toEqual({
      rows: [],
      totals: { items: 0, quantity: 0, value: '0.00' },
    });
  });
});
