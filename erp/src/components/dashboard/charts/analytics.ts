import Decimal from 'decimal.js';
import { zonedDateKey, zonedDateParts } from '@/lib/dashboard/dayRange';
import { effectiveSaleDate } from '@/lib/reports/accounting';
import { allocateCartDiscountShares } from '@/lib/services/saleDiscount.core';
import type { DailyRevenue, PaymentBreakdown, TopProduct } from './types';

type Decimalish = number | string | { toString(): string };

export interface AnalyticsSaleLine {
  productNameSnapshot: string;
  quantity: number;
  lineTotalAfterDiscount: Decimalish;
}

/** One accepted tender of a sale; split payments produce several (ARGUS #1103). */
export interface AnalyticsTender {
  method: string;
  amount: Decimalish;
}

export interface AnalyticsSale {
  totalAmount: Decimalish;
  /** Tax included in `totalAmount`; revenue is reported excl. tax (#1105). */
  taxAmount?: Decimalish;
  paymentMethod: string | null;
  /** Accounting date entered for a backdated/missed sale, when present. */
  saleDate: Date | null;
  /** Fallback accounting date for rows created before `saleDate` existed. */
  createdAt: Date;
  discountAmount: Decimalish;
  lines: AnalyticsSaleLine[];
  /**
   * Persisted payment legs. A split sale has one row per tender; when absent
   * (legacy rows) the single `paymentMethod` is the whole amount.
   */
  payments?: AnalyticsTender[];
}

/** A completed refund counted against the day it was issued (ARGUS #1104). */
export interface AnalyticsRefund {
  amount: Decimalish;
  createdAt: Date;
}

/**
 * Currency label for a chart axis (ARGUS #1106).
 *
 * The old `(v / 1000).toFixed(0) + 'k'` formatter rounded 500 up to "1k", so
 * two different bar/area heights carried the same label and no unit was shown.
 * Whole rupees with grouping keep every tick distinct and self-describing.
 */
export function formatChartAxisAmount(value: number): string {
  const amount = Number(value);
  if (!Number.isFinite(amount)) return 'Rs. 0';
  return `Rs. ${Math.round(amount).toLocaleString('en-US')}`;
}

/** Calendar date in the store's local timezone.
 *
 * Deliberately not `toISOString()`: that renders the UTC date, which is a day
 * behind for positive offsets (e.g. Sri Lanka, UTC+5:30), so the dashboard
 * window used to miss today and show a day outside the 7-day range.
 */
export function localDateKey(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/** Midnight at the start of the given date's local day. */
export function startOfLocalDay(date: Date): Date {
  const start = new Date(date);
  start.setHours(0, 0, 0, 0);
  return start;
}

/** Last millisecond of the given date's local day, for inclusive range ends. */
export function endOfLocalDay(date: Date): Date {
  const end = startOfLocalDay(date);
  end.setDate(end.getDate() + 1);
  end.setMilliseconds(-1);
  return end;
}

/**
 * Last `days` local calendar days, ending with today (inclusive), so the
 * window always contains exactly `days` buckets and today is the last one.
 *
 * ARGUS #1104: completed refunds are deducted from the day they were issued,
 * so a day with a return no longer overstates net sales.
 *
 * ARGUS #1105: revenue is the same basis as the P&L / Top Products — excl.
 * tax. `totalAmount` includes tax, so it is removed per sale.
 */
export function buildDailyRevenue(
  sales: AnalyticsSale[],
  days = 7,
  now = new Date(),
  refunds: AnalyticsRefund[] = [],
  timeZone?: string | null,
): DailyRevenue[] {
  const buckets = new Map<string, { revenue: number; salesCount: number; refunds: number }>();
  // ARGUS #1114: when a store zone is supplied, both the bucket keys and the
  // day the sale/refund belongs to come from that zone, not the host process.
  const keyOf = timeZone
    ? (date: Date) => zonedDateKey(date, timeZone)
    : localDateKey;
  const anchor = timeZone ? zonedDateParts(now, timeZone) : null;
  for (let offset = days - 1; offset >= 0; offset--) {
    if (anchor) {
      const day = new Date(
        Date.UTC(anchor.year, anchor.month - 1, anchor.day - offset),
      );
      const key = `${day.getUTCFullYear()}-${String(day.getUTCMonth() + 1).padStart(2, '0')}-${String(day.getUTCDate()).padStart(2, '0')}`;
      buckets.set(key, { revenue: 0, salesCount: 0, refunds: 0 });
    } else {
      const day = startOfLocalDay(now);
      day.setDate(day.getDate() - offset);
      buckets.set(localDateKey(day), { revenue: 0, salesCount: 0, refunds: 0 });
    }
  }

  for (const sale of sales) {
    // ARGUS #50: revenue belongs to the recorded sale date, not the moment the
    // till finished the transaction. Backdated sales otherwise land in the
    // wrong day bucket (or outside the 7-day window entirely).
    const bucket = buckets.get(keyOf(effectiveSaleDate(sale)));
    if (!bucket) continue;
    bucket.revenue += Number(sale.totalAmount) - Number(sale.taxAmount ?? 0);
    bucket.salesCount += 1;
  }

  for (const refund of refunds) {
    const bucket = buckets.get(keyOf(refund.createdAt));
    if (!bucket) continue;
    const amount = Number(refund.amount);
    bucket.refunds += amount;
    bucket.revenue -= amount;
  }

  return Array.from(buckets.entries()).map(([date, values]) => ({
    date,
    ...values,
  }));
}

/**
 * Collected amount per tender method. ARGUS #1103: a split sale used to report
 * only its `paymentMethod` ("SPLIT") and one lump sum, hiding which tenders
 * actually paid. Each persisted payment leg now counts separately, so a Cash +
 * Store Credit sale appears once under each method. Older rows without legs
 * still fall back to the single sale-level method.
 */
export function buildPaymentBreakdown(sales: AnalyticsSale[]): PaymentBreakdown[] {
  const payMap = new Map<string, { count: number; total: number }>();
  for (const sale of sales) {
    const tenders: AnalyticsTender[] =
      sale.payments && sale.payments.length > 0
        ? sale.payments
        : [{ method: sale.paymentMethod ?? 'OTHER', amount: sale.totalAmount }];

    for (const tender of tenders) {
      const method = tender.method || 'OTHER';
      const bucket = payMap.get(method) ?? { count: 0, total: 0 };
      bucket.count += 1;
      bucket.total += Number(tender.amount);
      payMap.set(method, bucket);
    }
  }

  return Array.from(payMap.entries()).map(([method, values]) => ({
    method,
    ...values,
  }));
}

/**
 * Revenue per product is the money actually collected for its lines: the
 * post-line-discount total minus the line's share of the cart-level discount
 * (the same allocation the POS uses before tax). Full unit price overstated
 * every cart-discounted sale, and tax/delivery are sale-level, not product
 * revenue. Fully discounted lines therefore report LKR 0.00.
 */
export function buildTopProducts(sales: AnalyticsSale[], limit = 7): TopProduct[] {
  const productMap = new Map<string, { quantity: number; revenue: Decimal }>();

  for (const sale of sales) {
    const lineTotals = sale.lines.map(
      (line) => new Decimal(line.lineTotalAfterDiscount.toString()),
    );
    const shares = allocateCartDiscountShares(
      lineTotals,
      new Decimal(sale.discountAmount.toString()),
    );

    sale.lines.forEach((line, index) => {
      const collected = lineTotals[index]!.minus(shares[index]!);
      const entry = productMap.get(line.productNameSnapshot) ?? {
        quantity: 0,
        revenue: new Decimal(0),
      };
      entry.quantity += line.quantity;
      entry.revenue = entry.revenue.plus(collected);
      productMap.set(line.productNameSnapshot, entry);
    });
  }

  return Array.from(productMap.entries())
    .map(([name, values]) => ({
      name,
      quantity: values.quantity,
      revenue: values.revenue.toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toNumber(),
    }))
    .sort((a, b) => b.revenue - a.revenue)
    .slice(0, limit);
}
