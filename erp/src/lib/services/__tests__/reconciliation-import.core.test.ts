import { describe, expect, it } from 'vitest';

import {
  buildStatementRawRows,
  describeImportResult,
  hasComparisonReport,
  readComparisonReport,
  readUnmatchedRows,
  summarizeStatementImport,
  unmatchedRowFromParsed,
} from '@/lib/services/reconciliation-import.core';
import { buildDeliveryComparison } from '@/lib/services/reconciliation-compare.core';

/**
 * ARGUS #512 — an import that matched nothing must be explainable from the
 * stored `StatementImport` row, and legacy imports must still summarise.
 */
describe('summarizeStatementImport', () => {
  it('uses the stored unmatched list for new imports', () => {
    const rawRows = buildStatementRawRows(
      [{ raw: { waybill: 'WB-1' } }],
      [unmatchedRowFromParsed({ waybill: 'WB-404', amount: '1000.00' })],
    );

    expect(
      summarizeStatementImport({
        rowCount: 1,
        matchedCount: 0,
        discrepancyCount: 0,
        rawRows,
      }),
    ).toEqual({ rowCount: 1, matchedCount: 0, discrepancyCount: 0, unmatchedCount: 1 });
  });

  it('derives the remainder for legacy array-shaped rawRows', () => {
    expect(
      summarizeStatementImport({
        rowCount: 31,
        matchedCount: 24,
        discrepancyCount: 3,
        rawRows: [{ waybill: 'WB-1' }],
      }),
    ).toEqual({ rowCount: 31, matchedCount: 24, discrepancyCount: 3, unmatchedCount: 4 });
  });

  it('does not go negative when counts disagree', () => {
    expect(
      summarizeStatementImport({
        rowCount: 1,
        matchedCount: 5,
        discrepancyCount: 5,
        rawRows: [],
      }).unmatchedCount,
    ).toBe(0);
  });

  it('handles a zero-match completed import', () => {
    const summary = summarizeStatementImport({
      rowCount: 2,
      matchedCount: 0,
      discrepancyCount: 0,
      rawRows: buildStatementRawRows(
        [],
        [unmatchedRowFromParsed({ waybill: 'WB-1' }), unmatchedRowFromParsed({ waybill: 'WB-2' })],
      ),
    });
    expect(summary.unmatchedCount).toBe(2);
  });
});

describe('readUnmatchedRows', () => {
  it('returns normalised unmatched rows from the structured payload', () => {
    const rawRows = buildStatementRawRows(
      [],
      [
        unmatchedRowFromParsed({
          waybill: ' WB-9 ',
          orderRef: '',
          amount: '500',
          fees: '25',
        }),
      ],
    );

    expect(readUnmatchedRows(rawRows)).toEqual([
      {
        waybill: 'WB-9',
        orderRef: null,
        barcode: null,
        amount: '500',
        fees: '25',
        status: null,
        date: null,
        payable: null,
      },
    ]);
  });

  it('returns nothing for legacy array-shaped or missing rawRows', () => {
    expect(readUnmatchedRows([{ waybill: 'WB-1' }])).toEqual([]);
    expect(readUnmatchedRows(null)).toEqual([]);
    expect(readUnmatchedRows({})).toEqual([]);
  });
});

describe('saved comparison snapshot', () => {
  const report = buildDeliveryComparison({
    deliveries: [
      {
        deliveryId: 'del-1',
        waybillId: 'BA900001',
        orderRef: 'QA-RECON-MATCH',
        expectedCod: 4375,
        deliveredAt: '2026-07-13T10:00:00.000Z',
        deliveryStatus: 'DELIVERED',
        shippingFee: 475,
        settlementStatus: 'PENDING_SETTLEMENT',
      },
    ],
    statementRows: [
      {
        waybill: 'BA900001',
        orderRef: 'QA-RECON-MATCH',
        amount: 4375,
        fees: 475,
        status: 'Delivered',
        date: '2026-07-13 14:00:00',
        raw: {},
      },
    ],
    from: '2026-07-01',
    to: '2026-07-31',
    filename: 'statement.xlsx',
  });

  it('stores and reads the full comparison report alongside unmatched rows', () => {
    const rawRows = buildStatementRawRows([{ raw: { waybill: 'BA900001' } }], [], report);

    expect(hasComparisonReport(rawRows)).toBe(true);
    expect(readComparisonReport(rawRows)).toEqual(report);
    expect(summarizeStatementImport({ rowCount: 1, matchedCount: 1, discrepancyCount: 0, rawRows }))
      .toEqual({ rowCount: 1, matchedCount: 1, discrepancyCount: 0, unmatchedCount: 0 });
  });

  it('returns null for legacy or malformed payloads without breaking history', () => {
    expect(readComparisonReport(undefined)).toBeNull();
    expect(readComparisonReport([{ waybill: 'BA900001' }])).toBeNull();
    expect(readComparisonReport({ rows: [], unmatched: [] })).toBeNull();
    expect(readComparisonReport({ comparison: { filename: 'x', rows: [] } })).toBeNull();
    expect(hasComparisonReport({ comparison: 'broken' })).toBe(false);
  });
});

describe('describeImportResult', () => {
  it('states the real counts, including zero matches', () => {
    expect(
      describeImportResult({
        rowCount: 1,
        matchedCount: 0,
        discrepancyCount: 0,
        unmatchedCount: 1,
      }),
    ).toBe('Statement imported: 1 row read, 0 matched, 0 discrepancies, 1 unmatched');
  });
});
