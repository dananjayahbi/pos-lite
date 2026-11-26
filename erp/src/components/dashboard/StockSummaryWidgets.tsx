'use client';

import Link from 'next/link';
import { AlertTriangle, Boxes, ClipboardList, Lock, RefreshCw, Wallet } from 'lucide-react';
import { useStockSummary } from '@/hooks/useStockSummary';
import { formatRupee } from '@/lib/format';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { PERMISSIONS } from '@/lib/constants/permissions';

interface StockSummaryWidgetsProps {
  permissions: string[];
}

function SummaryCard({
  label,
  value,
  helper,
  href,
  icon,
}: {
  label: string;
  value: React.ReactNode;
  helper: string;
  href: string;
  icon: React.ReactNode;
}) {
  return (
    <Link href={href} className="block transition-transform hover:-translate-y-0.5">
      <Card className="h-full border-mist bg-pearl transition-colors hover:border-terracotta/40">
        <CardContent className="flex h-full items-start justify-between gap-3 pt-6">
          <div>
            <p className="text-sm text-sand-ink">{label}</p>
            <div className="mt-1 text-2xl font-bold text-espresso">{value}</div>
            <p className="mt-1 text-xs text-mist-ink">{helper}</p>
          </div>
          <div className="rounded-xl bg-linen p-2.5 text-terracotta">{icon}</div>
        </CardContent>
      </Card>
    </Link>
  );
}

export function StockSummaryWidgets({ permissions }: StockSummaryWidgetsProps) {
  const { data, isLoading, isError, isFetching, refetch } = useStockSummary();
  // ARGUS #185: same gate as the valuation page and API.
  const canViewValue = permissions.includes(PERMISSIONS.STOCK.viewStockValuation);
  const summary = data?.data;

  // ARGUS #1110: a failed feed must look broken, not like a healthy zeroed
  // store. Show the error and a retry instead of rendering fallback zeros.
  if (isError) {
    return (
      <Card className="border-red-200 md:col-span-2 xl:col-span-4">
        <CardContent className="flex flex-col items-center gap-3 py-10 text-center">
          <p className="font-medium text-red-700">Stock summary could not be loaded.</p>
          <p className="text-sm text-red-600">
            These figures are unavailable, not zero. Retry to load them.
          </p>
          <Button
            variant="outline"
            size="sm"
            className="border-red-300 text-red-700 hover:bg-red-50"
            onClick={() => void refetch()}
            disabled={isFetching}
          >
            <RefreshCw className={`mr-2 h-4 w-4 ${isFetching ? 'animate-spin' : ''}`} />
            Retry
          </Button>
        </CardContent>
      </Card>
    );
  }

  const cards = [
    {
      label: 'Catalog Products',
      value: summary?.totalProducts ?? 0,
      helper: 'Active products currently tracked',
      href: '/inventory',
      icon: <Boxes className="h-6 w-6" />,
    },
    {
      label: 'Low Stock Variants',
      value: summary?.lowStockVariants ?? 0,
      helper: 'Variants at or below threshold',
      href: '/stock-control/low-stock',
      icon: <AlertTriangle className="h-6 w-6" />,
    },
    {
      label: 'Pending Stock Takes',
      value: summary?.pendingStockTakes ?? 0,
      helper: 'Stock takes waiting for approval',
      href: '/stock-control/stock-takes',
      icon: <ClipboardList className="h-6 w-6" />,
    },
    {
      // ARGUS #1111: the valuation snapshot excludes tax, so say so instead of
      // the ambiguous "Inventory Retail Value".
      label: 'Retail value (excl. tax)',
      value:
        canViewValue && summary?.totalStockValue != null ? (
          formatRupee(summary.totalStockValue)
        ) : (
          <span className="inline-flex items-center gap-2 text-base font-medium text-mist-ink">
            <Lock className="h-4 w-4" /> Restricted
          </span>
        ),
      helper: canViewValue ? 'Snapshot across active variants' : 'Requires valuation permission',
      href: '/stock-control/valuation',
      icon: <Wallet className="h-6 w-6" />,
    },
  ];

  return (
    <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-4">
      {isLoading
        ? Array.from({ length: 4 }).map((_, index) => (
            <Card key={index}>
              <CardContent className="space-y-3 pt-6">
                <Skeleton className="h-4 w-32" />
                <Skeleton className="h-8 w-24" />
                <Skeleton className="h-3 w-36" />
              </CardContent>
            </Card>
          ))
        : cards.map((card) => <SummaryCard key={card.label} {...card} />)}
    </div>
  );
}
