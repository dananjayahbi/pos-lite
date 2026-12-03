import { prisma } from '@/lib/prisma';
import { netRefundAmount, saleAccountingDateWhere } from '@/lib/reports/accounting';
import {
  STORE_TIME_ZONE,
  endOfZonedDay,
  startOfZonedDay,
  zonedDateParts,
} from '@/lib/dashboard/dayRange';
import { RevenueTrendChart } from './charts/RevenueTrendChart';
import { SalesByPaymentChart } from './charts/SalesByPaymentChart';
import { TopProductsChart } from './charts/TopProductsChart';
import {
  buildDailyRevenue,
  buildPaymentBreakdown,
  buildTopProducts,
} from './charts/analytics';
import type { ChartAnalytics } from './charts/types';

async function fetchChartAnalytics(tenantId: string): Promise<ChartAnalytics> {
  // Six days back + today = the 7 store (Asia/Colombo) calendar days shown in
  // the charts. ARGUS #1114: never derive the window from the host timezone.
  const now = new Date();
  const today = zonedDateParts(now, STORE_TIME_ZONE);
  const since = startOfZonedDay(
    new Date(Date.UTC(today.year, today.month - 1, today.day - 6)),
    STORE_TIME_ZONE,
  );
  const until = endOfZonedDay(now, STORE_TIME_ZONE);

  const sales = await prisma.sale.findMany({
    where: {
      tenantId,
      status: 'COMPLETED',
      // ARGUS #50: select on the recorded sale date (falling back to createdAt),
      // not the till completion time.
      ...saleAccountingDateWhere(since, until),
    },
    include: {
      lines: {
        select: {
          quantity: true,
          lineTotalAfterDiscount: true,
          productNameSnapshot: true,
        },
      },
      // ARGUS #1103: split sales must be reported per tender, not as one
      // opaque "SPLIT" method.
      payments: { select: { method: true, amount: true } },
    },
  });

  // ARGUS #1104: completed refunds are part of the same 7-day window, so the
  // trend shows net revenue instead of gross takings on days with a return.
  const returnRows = await prisma.return.findMany({
    where: {
      tenantId,
      status: 'COMPLETED',
      createdAt: { gte: since, lte: until },
    },
    select: {
      refundAmount: true,
      taxAmount: true,
      createdAt: true,
      originalSale: { select: { subtotal: true, discountAmount: true } },
    },
  });

  const refunds = returnRows.map((row) => ({
    // Refund amounts include tax; revenue is reported excl. tax (#1105).
    amount: netRefundAmount(
      Number(row.refundAmount) - Number(row.taxAmount),
      row.originalSale.subtotal,
      row.originalSale.discountAmount,
    ),
    createdAt: row.createdAt,
  }));

  return {
    dailyRevenue: buildDailyRevenue(sales, 7, now, refunds, STORE_TIME_ZONE),
    paymentBreakdown: buildPaymentBreakdown(sales),
    topProducts: buildTopProducts(sales),
  };
}

export async function AnalyticsSection({
  tenantId,
}: {
  tenantId: string;
}) {
  const analytics = await fetchChartAnalytics(tenantId);

  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
      <div className="lg:col-span-2">
        <RevenueTrendChart data={analytics.dailyRevenue} />
      </div>
      <SalesByPaymentChart data={analytics.paymentBreakdown} />
      <TopProductsChart data={analytics.topProducts} />
    </div>
  );
}
