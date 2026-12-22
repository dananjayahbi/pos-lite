import { Suspense } from 'react';
import { redirect } from 'next/navigation';
import Link from 'next/link';
import { auth } from '@/lib/auth';
import { denialRouteFor } from '@/lib/auth/page-guards';
import { prisma } from '@/lib/prisma';
import { Prisma } from '@/generated/prisma/client';
import { LOW_STOCK_PRODUCT_SCOPE_SQL, LOW_STOCK_SQL_PREDICATE } from '@/lib/inventory/lowStockPredicate';
import { lowStockCardSubtitle } from '@/lib/dashboard/lowStockNote.core';
import { formatRupee } from '@/lib/format';
import { netRefundAmount, saleAccountingDateWhere } from '@/lib/reports/accounting';
import { getDefaultRouteForRole } from '@/lib/utils/default-route';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { Badge } from '@/components/ui/badge';
import { PERMISSIONS } from '@/lib/constants/permissions';
import { hasPermission } from '@/lib/utils/permissions';
import { ShoppingBag, TrendingUp, AlertTriangle, Users } from 'lucide-react';
import { StockSummaryWidgets } from '@/components/dashboard/StockSummaryWidgets';
import { RecentStockMovementsCard } from '@/components/dashboard/RecentStockMovementsCard';
import { QuickNav } from '@/components/dashboard/QuickNav';
import { AnalyticsSection } from '@/components/dashboard/AnalyticsSection';
import { endOfZonedDay, startOfZonedDay, STORE_TIME_ZONE } from '@/lib/dashboard/dayRange';
import { formatRecentSaleTimestamp } from '@/components/dashboard/recentSaleTime';
import { formatVariantLabel } from '@/lib/products/variant-label';
import {
  resolveRecentSalePayment,
  type RecentSalePaymentTone,
} from '@/components/dashboard/recentSalePayment';

const PAYMENT_TONE_CLASS: Record<RecentSalePaymentTone, string> = {
  cash: 'bg-green-100 text-green-800',
  card: 'bg-blue-100 text-blue-800',
  bank: 'bg-indigo-100 text-indigo-800',
  qr: 'bg-purple-100 text-purple-800',
  credit: 'bg-purple-100 text-purple-800',
  split: 'bg-purple-100 text-purple-800',
  zero: 'bg-gray-100 text-gray-700',
  neutral: 'bg-gray-100 text-gray-700',
};

function StatCard({
  label,
  value,
  icon,
  sub,
}: {
  label: string;
  value: string | number;
  icon: React.ReactNode;
  sub?: string;
}) {
  return (
    <Card>
      <CardContent className="flex items-start justify-between pt-6">
        <div>
          <p className="text-sand-ink text-sm">{label}</p>
          <p className="text-espresso mt-1 text-2xl font-bold">{value}</p>
          {sub && <p className="text-mist-ink mt-1 text-xs">{sub}</p>}
        </div>
        <div className="bg-linen text-terracotta rounded-xl p-2.5">{icon}</div>
      </CardContent>
    </Card>
  );
}

function StatsSkeleton() {
  return (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
      {Array.from({ length: 4 }).map((_, i) => (
        <div key={i} className="border-mist bg-pearl h-28 animate-pulse rounded-xl border" />
      ))}
    </div>
  );
}

function TableSkeleton() {
  return (
    <div className="space-y-2 px-6">
      {Array.from({ length: 5 }).map((_, i) => (
        <div key={i} className="bg-linen h-10 animate-pulse rounded-md" />
      ))}
    </div>
  );
}

async function TodayStats({
  tenantId,
  showSales,
  showStock,
}: {
  tenantId: string;
  showSales: boolean;
  showStock: boolean;
}) {
  // ARGUS #1114: "today" is the store's Colombo calendar day, independent of
  // whatever timezone the dashboard server process runs in.
  const todayStart = startOfZonedDay(new Date(), STORE_TIME_ZONE);
  const todayEnd = endOfZonedDay(new Date(), STORE_TIME_ZONE);

  // ARGUS #1108: each panel is also a server-side data boundary. A stock-only
  // role must not receive management sales/customer totals at all, so the
  // queries themselves are skipped, not just the cards.
  const salesCards = showSales ? await buildSalesCards(tenantId, todayStart, todayEnd) : null;

  let stockCard: React.ReactNode = null;
  if (showStock) {
    const lowStockResult = await prisma.$queryRaw<[{ count: bigint }]>`
        SELECT COUNT(*) as count
        FROM "product_variants" pv
        JOIN "products" p ON pv."productId" = p."id"
        WHERE pv."tenantId" = ${tenantId}
          AND pv."deletedAt" IS NULL
          AND ${Prisma.raw(LOW_STOCK_PRODUCT_SCOPE_SQL)}
          AND ${Prisma.raw(LOW_STOCK_SQL_PREDICATE)}
      `;
    const lowStockCount = Number(lowStockResult[0]?.count ?? 0);
    stockCard = (
      <StatCard
        label="Low Stock Alerts"
        value={lowStockCount}
        icon={<AlertTriangle className="h-6 w-6" />}
        sub={lowStockCardSubtitle(lowStockCount)}
      />
    );
  }

  if (!salesCards && !stockCard) return null;

  return (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
      {salesCards}
      {stockCard}
    </div>
  );
}

async function buildSalesCards(tenantId: string, todayStart: Date, todayEnd: Date) {
  const [todaySales, todayReturns, totalCustomers] = await Promise.all([
    prisma.sale.findMany({
      where: {
        tenantId,
        status: 'COMPLETED',
        // ARGUS #50: today's revenue follows the recorded sale date, so a
        // backdated sale counted on its own day and not on completion time.
        ...saleAccountingDateWhere(todayStart, todayEnd),
      },
      select: { totalAmount: true, taxAmount: true },
    }),
    // ARGUS #1104: refunds issued today reduce today's net revenue.
    prisma.return.findMany({
      where: {
        tenantId,
        status: 'COMPLETED',
        createdAt: { gte: todayStart, lte: todayEnd },
      },
      select: {
        refundAmount: true,
        taxAmount: true,
        originalSale: { select: { subtotal: true, discountAmount: true } },
      },
    }),
    prisma.customer.count({
      where: { tenantId, isActive: true, deletedAt: null },
    }),
  ]);

  const grossRevenue = todaySales.reduce((sum, s) => sum + Number(s.totalAmount), 0);
  // ARGUS #1105: one stated basis, matching the P&L / Top Products — revenue
  // excl. tax. The tax portion is shown separately instead of being silently
  // folded into "revenue".
  const taxCollected = todaySales.reduce((sum, s) => sum + Number(s.taxAmount), 0);
  const todayRefunds = todayReturns.reduce(
    (sum, row) =>
      sum +
      netRefundAmount(
        Number(row.refundAmount) - Number(row.taxAmount),
        row.originalSale.subtotal,
        row.originalSale.discountAmount,
      ).toNumber(),
    0,
  );
  const netRevenue = grossRevenue - taxCollected - todayRefunds;

  return (
    <>
      <StatCard
        label="Today's Revenue (excl. tax)"
        value={formatRupee(netRevenue)}
        icon={<TrendingUp className="h-6 w-6" />}
        sub={`${todaySales.length} transaction${todaySales.length !== 1 ? 's' : ''} · ${formatRupee(taxCollected)} tax · ${formatRupee(todayRefunds)} refunded`}
      />
      <StatCard
        label="Today's Sales"
        value={todaySales.length}
        icon={<ShoppingBag className="h-6 w-6" />}
        sub="Completed today"
      />
      <StatCard
        label="Active Customers"
        value={totalCustomers.toLocaleString()}
        icon={<Users className="h-6 w-6" />}
        sub="All time"
      />
    </>
  );
}

async function RecentSales({ tenantId }: { tenantId: string }) {
  const sales = await prisma.sale.findMany({
    where: { tenantId, status: 'COMPLETED' },
    orderBy: { completedAt: 'desc' },
    take: 8,
    select: {
      id: true,
      totalAmount: true,
      paymentMethod: true,
      zeroValueReason: true,
      completedAt: true,
      customer: { select: { name: true } },
      payments: { select: { method: true, amount: true } },
      _count: { select: { lines: true } },
    },
  });

  if (sales.length === 0) {
    return <p className="text-sand-ink py-8 text-center text-sm">No sales recorded yet.</p>;
  }

  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>Customer</TableHead>
          <TableHead>Items</TableHead>
          <TableHead>Payment</TableHead>
          <TableHead>Amount</TableHead>
          <TableHead>Date &amp; Time</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {sales.map((sale) => {
          const payment = resolveRecentSalePayment(sale);
          return (
            <TableRow key={sale.id}>
              <TableCell className="text-espresso">{sale.customer?.name ?? 'Walk-in'}</TableCell>
              <TableCell>{sale._count.lines}</TableCell>
              <TableCell>
                <Badge className={PAYMENT_TONE_CLASS[payment.tone]}>{payment.label}</Badge>
              </TableCell>
              <TableCell className="text-espresso font-medium">
                {formatRupee(Number(sale.totalAmount))}
              </TableCell>
              <TableCell className="text-sand-ink text-sm">
                {sale.completedAt ? formatRecentSaleTimestamp(sale.completedAt) : '-'}
              </TableCell>
            </TableRow>
          );
        })}
      </TableBody>
    </Table>
  );
}

type LowStockRow = {
  id: string;
  sku: string;
  form: string | null;
  packSize: string | null;
  stockQuantity: number;
  lowStockThreshold: number;
  productId: string;
  productName: string;
};

async function LowStockItems({ tenantId }: { tenantId: string }) {
  const rows = await prisma.$queryRaw<LowStockRow[]>`
    SELECT
      pv."id",
      pv."sku",
      pv."form",
      pv."packSize",
      pv."stockQuantity",
      pv."lowStockThreshold",
      pv."productId",
      p."name" AS "productName"
    FROM "product_variants" pv
    JOIN "products" p ON pv."productId" = p."id"
    WHERE pv."tenantId" = ${tenantId}
      AND pv."deletedAt" IS NULL
      AND ${Prisma.raw(LOW_STOCK_PRODUCT_SCOPE_SQL)}
      AND ${Prisma.raw(LOW_STOCK_SQL_PREDICATE)}
    ORDER BY pv."stockQuantity" ASC
    LIMIT 8
  `;

  if (rows.length === 0) {
    return <p className="text-sand-ink py-8 text-center text-sm">All stock levels are healthy.</p>;
  }

  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>Product</TableHead>
          <TableHead>SKU</TableHead>
          <TableHead>In Stock</TableHead>
          <TableHead>Min</TableHead>
          <TableHead />
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((v) => {
          const variantLabel = formatVariantLabel(v);
          return (
            <TableRow key={v.id}>
              <TableCell className="text-espresso font-medium">
                {v.productName}
                {variantLabel && (
                  <span className="text-sand-ink ml-1 text-xs">· {variantLabel}</span>
                )}
              </TableCell>
              <TableCell className="font-mono text-sm">{v.sku}</TableCell>
              <TableCell>
                <span
                  className={
                    v.stockQuantity === 0
                      ? 'font-semibold text-red-600'
                      : 'font-semibold text-amber-600'
                  }
                >
                  {v.stockQuantity}
                </span>
              </TableCell>
              <TableCell className="text-sand-ink">{v.lowStockThreshold}</TableCell>
              <TableCell>
                <Link
                  href={`/inventory/${v.productId}`}
                  className="text-terracotta text-sm hover:underline"
                >
                  View
                </Link>
              </TableCell>
            </TableRow>
          );
        })}
      </TableBody>
    </Table>
  );
}

export default async function StoreDashboardPage() {
  const session = await auth();
  if (!session?.user?.tenantId) {
    redirect(denialRouteFor(session?.user));
  }

  const defaultRoute = getDefaultRouteForRole(session.user.role, session.user.customRoleId);
  if (defaultRoute !== '/dashboard') {
    redirect(defaultRoute);
  }

  const { tenantId } = session.user;
  const permissions = Array.isArray(session.user.permissions)
    ? session.user.permissions.filter(
        (permission): permission is string => typeof permission === 'string',
      )
    : [];
  const tenant = await prisma.tenant.findUnique({
    where: { id: tenantId },
    select: { name: true },
  });

  // ARGUS #1108: STOCK_CLERK's default route is the dashboard, but it has no
  // sales/report permission. Management sales panels are gated here (server
  // side) and their queries are skipped entirely for roles without access.
  const canViewSales =
    hasPermission(session.user, PERMISSIONS.REPORT.viewSalesReport) ||
    hasPermission(session.user, PERMISSIONS.SALE.viewSaleHistory);
  const canViewStock = hasPermission(session.user, PERMISSIONS.STOCK.viewStock);

  return (
    <div className="space-y-8 p-6">
      {/* Header */}
      <div>
        <h1 className="font-display text-espresso text-2xl font-bold">Dashboard</h1>
        {tenant && <p className="text-sand-ink mt-1 text-sm">{tenant.name}</p>}
      </div>

      {/* KPI Cards */}
      {(canViewSales || canViewStock) && (
        <Suspense fallback={<StatsSkeleton />}>
          <TodayStats tenantId={tenantId} showSales={canViewSales} showStock={canViewStock} />
        </Suspense>
      )}

      {canViewStock && (
        <div className="space-y-4">
          <div>
            <h2 className="text-espresso text-lg font-semibold">Inventory Snapshot</h2>
            <p className="text-sand-ink mt-1 text-sm">
              Stock KPIs and the freshest movement trail, pulled into the owner dashboard.
            </p>
          </div>

          <StockSummaryWidgets permissions={permissions} />
        </div>
      )}

      {/* Quick Navigation */}
      <QuickNav permissions={permissions} userRole={session.user.role} />

      {/* Analytics Charts — sales data requires sale/report access. */}
      {canViewSales && (
        <div className="space-y-4">
          <div>
            <h2 className="text-espresso text-lg font-semibold">Business Analytics</h2>
            <p className="text-sand-ink mt-1 text-sm">Key metrics and trends from the last 7 days.</p>
          </div>

          <Suspense
            fallback={
              <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
                <div className="border-mist bg-pearl h-80 animate-pulse rounded-xl border lg:col-span-2" />
                <div className="border-mist bg-pearl h-72 animate-pulse rounded-xl border" />
                <div className="border-mist bg-pearl h-72 animate-pulse rounded-xl border" />
              </div>
            }
          >
            <AnalyticsSection tenantId={tenantId} />
          </Suspense>
        </div>
      )}

      {/* Bottom panels */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        {/* Recent Sales */}
        {canViewSales && (
          <Card>
            <CardHeader className="flex flex-row items-center justify-between">
              <CardTitle className="text-espresso text-base font-semibold">Recent Sales</CardTitle>
              <Link href="/sales" className="text-terracotta text-xs hover:underline">
                View all →
              </Link>
            </CardHeader>
            <CardContent className="px-0">
              <Suspense fallback={<TableSkeleton />}>
                <RecentSales tenantId={tenantId} />
              </Suspense>
            </CardContent>
          </Card>
        )}

        {/* Low Stock Alerts — stock data only. */}
        {canViewStock && (
          <Card>
            <CardHeader className="flex flex-row items-center justify-between">
              <CardTitle className="text-espresso text-base font-semibold">
                Low Stock Alerts
              </CardTitle>
              <Link
                href="/stock-control/low-stock"
                className="text-terracotta text-xs hover:underline"
              >
                View all →
              </Link>
            </CardHeader>
            <CardContent className="px-0">
              <Suspense fallback={<TableSkeleton />}>
                <LowStockItems tenantId={tenantId} />
              </Suspense>
            </CardContent>
          </Card>
        )}
      </div>

      {canViewStock && <RecentStockMovementsCard />}
    </div>
  );
}
