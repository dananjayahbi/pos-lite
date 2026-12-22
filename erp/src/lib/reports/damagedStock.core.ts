import Decimal from 'decimal.js';

export interface DamagedStockSourceLine {
  id: string;
  quantity: number;
  variantId: string;
  originalSaleLine: {
    costPriceSnapshot: Decimal | { toString(): string } | number | string | null;
  };
  variant: {
    sku: string | null;
    form: string | null;
    packSize: string | null;
    costPrice: Decimal | { toString(): string } | number | string;
    product: { name: string };
  };
  return: {
    id: string;
    originalSaleId: string;
    reason: string;
    refundMethod: string;
    createdAt: Date | string;
  };
}

export interface DamagedStockReportRow {
  id: string;
  returnRef: string;
  originalSaleRef: string;
  productName: string;
  variantLabel: string;
  sku: string;
  quantity: number;
  unitCost: string;
  totalValue: string;
  reason: string;
  refundMethod: string;
  createdAt: string;
}

export interface DamagedStockReport {
  rows: DamagedStockReportRow[];
  totals: {
    items: number;
    quantity: number;
    value: string;
  };
}

function toDecimal(value: Decimal | { toString(): string } | number | string | null | undefined): Decimal {
  return new Decimal(value?.toString() ?? '0');
}

function round2(value: Decimal): Decimal {
  return value.toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
}

/**
 * Build the damaged-stock value report from return lines that were NOT
 * restocked. Cost uses the original sale-line snapshot when present, else the
 * variant's current cost (same fallback rule as COGS/P&L).
 */
export function buildDamagedStockReport(
  lines: readonly DamagedStockSourceLine[],
): DamagedStockReport {
  let totalQuantity = 0;
  let totalValue = new Decimal(0);

  const rows = lines
    .map((line): DamagedStockReportRow => {
      const quantity = Math.max(0, line.quantity);
      const unitCost = round2(
        toDecimal(line.originalSaleLine.costPriceSnapshot ?? line.variant.costPrice),
      );
      const lineValue = round2(unitCost.times(quantity));
      totalQuantity += quantity;
      totalValue = totalValue.plus(lineValue);
      return {
        id: line.id,
        returnRef: line.return.id.slice(0, 8).toUpperCase(),
        originalSaleRef: line.return.originalSaleId.slice(0, 8).toUpperCase(),
        productName: line.variant.product.name,
        variantLabel: [line.variant.form, line.variant.packSize].filter(Boolean).join(' / ') || 'Default',
        sku: line.variant.sku ?? '-',
        quantity,
        unitCost: unitCost.toFixed(2),
        totalValue: lineValue.toFixed(2),
        reason: line.return.reason,
        refundMethod: line.return.refundMethod,
        createdAt:
          line.return.createdAt instanceof Date
            ? line.return.createdAt.toISOString()
            : String(line.return.createdAt),
      };
    })
    .sort((left, right) => right.createdAt.localeCompare(left.createdAt));

  return {
    rows,
    totals: {
      items: rows.length,
      quantity: totalQuantity,
      value: round2(totalValue).toFixed(2),
    },
  };
}
