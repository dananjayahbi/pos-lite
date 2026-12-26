'use client';

import Link from 'next/link';
import { PackagePlus, History, ClipboardList, Lock, AlertTriangle } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { useStockSummary } from '@/hooks/useStockSummary';
import { useRecentMovements } from '@/hooks/useRecentMovements';
import { stockActorLabel } from '@/lib/stock/actor-label';
import { formatRupee } from '@/lib/format';
import { stockMovementReasonLabel } from '@/lib/constants/stock-movement';
import { formatStockMovementDisplayTimestamp } from '@/lib/stock/movement-timestamp';
import { PERMISSIONS } from '@/lib/constants/permissions';
import { formatQuantityWithUnit } from '@/lib/units/quantity.core';

interface StockControlDashboardProps {
  permissions: string[];
}

// ARGUS #189: badges share the movement-ledger label vocabulary; only the
// colour class is dashboard-specific.
const REASON_BADGE_CLASS: Record<string, string> = {
  FOUND: 'bg-green-100 text-green-800 hover:bg-green-100',
  PURCHASE_RECEIVED: 'bg-green-100 text-green-800 hover:bg-green-100',
  INITIAL_STOCK: 'bg-green-100 text-green-800 hover:bg-green-100',
  SALE_RETURN: 'bg-amber-100 text-amber-800 hover:bg-amber-100',
  RETURNED_TO_SUPPLIER: 'bg-amber-100 text-amber-800 hover:bg-amber-100',
  DAMAGED: 'bg-red-100 text-red-800 hover:bg-red-100',
  STOLEN: 'bg-red-100 text-red-800 hover:bg-red-100',
  DATA_ERROR: 'bg-blue-100 text-blue-800 hover:bg-blue-100',
  STOCK_TAKE_ADJUSTMENT: 'bg-blue-100 text-blue-800 hover:bg-blue-100',
};

function formatDateTime(dateStr: string): string {
  return formatStockMovementDisplayTimestamp(dateStr);
}

export function StockControlDashboard({ permissions }: StockControlDashboardProps) {
  const { data: summaryRes, isLoading: summaryLoading } = useStockSummary();
  const { data: movementsRes, isLoading: movementsLoading } = useRecentMovements();

  const summary = summaryRes?.data;
  const movements = movementsRes?.data;

  const canAdjust = permissions.includes('stock:adjust');
  const canViewStock = permissions.includes('stock:view');
  const canManageStockTakes = permissions.includes('stock:take');
  // ARGUS #185: gate the card on the same key as the valuation page and API,
  // not the narrower product cost-price key.
  const canViewStockValue = permissions.includes(PERMISSIONS.STOCK.viewStockValuation);

  return (
    <div className="space-y-6 p-6 md:p-8">
      {/* Page Header */}
      <div>
        <h1 className="font-display text-2xl font-bold text-espresso">Stock Control</h1>
        <p className="mt-1 font-body text-sm text-mist-ink">
          Monitor inventory levels, manage stock adjustments, and track movements.
        </p>
      </div>

      {/* KPI Cards */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-4">
        {/* Total Products */}
        <Card className="border-sand/40">
          <CardHeader className="pb-2">
            <CardTitle className="font-body text-sm font-medium text-mist-ink">
              Total Products
            </CardTitle>
          </CardHeader>
          <CardContent>
            {summaryLoading ? (
              <Skeleton className="h-9 w-20" />
            ) : (
              <p className="font-display text-3xl font-bold text-espresso">
                {summary?.totalProducts ?? 0}
              </p>
            )}
            <p className="mt-1 font-body text-xs text-mist-ink">Active products in catalog</p>
          </CardContent>
        </Card>

        {/* Low Stock Variants */}
        <Card className="border-sand/40">
          <CardHeader className="pb-2">
            <CardTitle className="font-body text-sm font-medium text-mist-ink">
              Low Stock Variants
            </CardTitle>
          </CardHeader>
          <CardContent>
            {summaryLoading ? (
              <Skeleton className="h-9 w-20" />
            ) : (
              <p
                className={`font-display text-3xl font-bold ${
                  (summary?.lowStockVariants ?? 0) > 0
                    ? 'text-[#B7791F]'
                    : 'text-green-600'
                }`}
              >
                {summary?.lowStockVariants ?? 0}
              </p>
            )}
            <p className="mt-1 font-body text-xs text-mist-ink">
              Variants at or below threshold
            </p>
          </CardContent>
        </Card>

        {/* Pending Stock Takes */}
        <Card className="border-sand/40">
          <CardHeader className="pb-2">
            <CardTitle className="font-body text-sm font-medium text-mist-ink">
              Pending Stock Takes
            </CardTitle>
          </CardHeader>
          <CardContent>
            {summaryLoading ? (
              <Skeleton className="h-9 w-20" />
            ) : (
              <p
                className={`font-display text-3xl font-bold ${
                  (summary?.pendingStockTakes ?? 0) > 0
                    ? 'text-[#1D4E89]'
                    : 'text-mist-ink'
                }`}
              >
                {summary?.pendingStockTakes ?? 0}
              </p>
            )}
            <p className="mt-1 font-body text-xs text-mist-ink">Awaiting approval</p>
          </CardContent>
        </Card>

        {/* Total Stock Value */}
        <Card className="border-sand/40">
          <CardHeader className="pb-2">
            <CardTitle className="font-body text-sm font-medium text-mist-ink">
              Total Stock Value (Retail)
            </CardTitle>
          </CardHeader>
          <CardContent>
            {summaryLoading ? (
              <Skeleton className="h-9 w-32" />
            ) : canViewStockValue && summary?.totalStockValue != null ? (
              <p className="font-display text-3xl font-bold text-espresso">
                {formatRupee(summary.totalStockValue)}
              </p>
            ) : (
              <div className="flex items-center gap-2 text-mist-ink">
                <Lock className="h-5 w-5" />
                <span className="font-body text-sm">Restricted</span>
              </div>
            )}
            <p className="mt-1 font-body text-xs text-mist-ink">
              {canViewStockValue ? 'Based on retail prices' : 'Insufficient permissions'}
            </p>
          </CardContent>
        </Card>
      </div>

      {/* Low Stock Alert Banner */}
      {!summaryLoading && (summary?.lowStockVariants ?? 0) > 0 && (
        <div className="flex items-center gap-3 rounded-lg border border-amber-300 bg-amber-50 px-4 py-3">
          <AlertTriangle className="h-5 w-5 shrink-0 text-[#B7791F]" />
          <p className="flex-1 font-body text-sm text-[#B7791F]">
            <strong>{summary?.lowStockVariants}</strong> variants are at or below their low stock
            threshold.
          </p>
          {/* ARGUS #1159: only offer the list link to a role that can open it. */}
          {canViewStock ? (
            <Link
              href="/stock-control/low-stock"
              className="whitespace-nowrap font-body text-sm font-medium text-[#B7791F] underline-offset-2 hover:underline"
            >
              View Low Stock List →
            </Link>
          ) : (
            <span className="whitespace-nowrap font-body text-sm font-medium text-[#B7791F]">
              Stock access required to view the list
            </span>
          )}

        </div>
      )}

      {/* ARGUS #188: the banner above is the single low-stock call to action.
          The extra LowStockAlertBadge duplicated the same count with a second
          link to the same list. */}

      {/* Quick Actions */}
      <div>
        <h2 className="mb-3 font-display text-lg font-semibold text-espresso">Quick Actions</h2>
        <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
          <QuickActionCard
            href="/stock-control/adjust"
            icon={<PackagePlus className="h-6 w-6" />}
            title="Manual Stock Adjustment"
            description="Add or remove stock with reason tracking"
            allowed={canAdjust}
          />
          <QuickActionCard
            href="/stock-control/movements"
            icon={<History className="h-6 w-6" />}
            title="Stock Movement History"
            description="View all stock changes and audit trail"
            allowed={canViewStock}
          />
          <QuickActionCard
            href="/stock-control/stock-takes"
            icon={<ClipboardList className="h-6 w-6" />}
            title="Stock Takes"
            description="Conduct and manage stock take sessions"
            allowed={canManageStockTakes}
          />
        </div>
      </div>

      {/* Recent Activity Table */}
      <div>
        <h2 className="mb-3 font-display text-lg font-semibold text-espresso">Recent Activity</h2>
        <Card className="border-sand/40">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="font-body">Date/Time</TableHead>
                <TableHead className="font-body">SKU</TableHead>
                <TableHead className="font-body">Reason</TableHead>
                <TableHead className="font-body text-right">Delta</TableHead>
                <TableHead className="font-body">Actor</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {movementsLoading ? (
                Array.from({ length: 5 }).map((_, i) => (
                  <TableRow key={i}>
                    <TableCell><Skeleton className="h-4 w-32" /></TableCell>
                    <TableCell><Skeleton className="h-4 w-20" /></TableCell>
                    <TableCell><Skeleton className="h-5 w-24" /></TableCell>
                    <TableCell className="text-right"><Skeleton className="ml-auto h-4 w-10" /></TableCell>
                    <TableCell><Skeleton className="h-4 w-28" /></TableCell>
                  </TableRow>
                ))
              ) : !movements || movements.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={5} className="py-8 text-center font-body text-sm text-mist-ink">
                    No recent stock movements
                  </TableCell>
                </TableRow>
              ) : (
                movements.map((m) => {
                  const badge = {
                    label: stockMovementReasonLabel(m.reason),
                    className:
                      REASON_BADGE_CLASS[m.reason] ??
                      'bg-gray-100 text-gray-800 hover:bg-gray-100',
                  };
                  const isPositive = m.quantityDelta > 0;

                  return (
                    <TableRow key={m.id}>
                      <TableCell className="font-body text-sm text-espresso">
                        {formatDateTime(m.createdAt)}
                      </TableCell>
                      <TableCell className="font-mono text-sm text-espresso">
                        {m.variant.sku}
                      </TableCell>
                      <TableCell>
                        <Badge variant="secondary" className={badge.className}>
                          {badge.label}
                        </Badge>
                      </TableCell>
                      <TableCell className="text-right">
                        <span
                          className={`font-body text-sm font-bold ${
                            isPositive ? 'text-green-600' : 'text-red-600'
                          }`}
                        >
                          {isPositive ? '+' : ''}
                          {formatQuantityWithUnit(
                            m.quantityDelta,
                            m.variant.unitShortLabel,
                          )}
                        </span>
                      </TableCell>
                      <TableCell className="font-body text-sm text-espresso">
                        {stockActorLabel(m.actor)}
                      </TableCell>
                    </TableRow>
                  );
                })
              )}
            </TableBody>
          </Table>
        </Card>
      </div>
    </div>
  );
}

/* ── Quick Action Card ──────────────────────────────────────────────────── */

interface QuickActionCardProps {
  href: string;
  icon: React.ReactNode;
  title: string;
  description: string;
  allowed: boolean;
}

function QuickActionCard({ href, icon, title, description, allowed }: QuickActionCardProps) {
  if (!allowed) {
    return (
      <Card className="relative border-sand/40 opacity-50 cursor-not-allowed">
        <CardContent className="flex items-start gap-4 p-5">
          <div className="text-mist-ink">{icon}</div>
          <div className="flex-1">
            <p className="font-body text-sm font-semibold text-espresso">{title}</p>
            <p className="mt-0.5 font-body text-xs text-mist-ink">{description}</p>
          </div>
          <Lock className="h-4 w-4 text-mist-ink" />
        </CardContent>
      </Card>
    );
  }

  return (
    <Link href={href}>
      <Card className="border-sand/40 transition-all hover:bg-espresso/5 hover:shadow-md">
        <CardContent className="flex items-start gap-4 p-5">
          <div className="text-espresso">{icon}</div>
          <div className="flex-1">
            <p className="font-body text-sm font-semibold text-espresso">{title}</p>
            <p className="mt-0.5 font-body text-xs text-mist-ink">{description}</p>
          </div>
        </CardContent>
      </Card>
    </Link>
  );
}
