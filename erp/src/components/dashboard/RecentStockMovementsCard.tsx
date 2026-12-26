'use client';

import Link from 'next/link';
import { RefreshCw } from 'lucide-react';
import { useRecentMovements } from '@/hooks/useRecentMovements';
import { stockActorLabel } from '@/lib/stock/actor-label';
import { formatQuantityWithUnit } from '@/lib/units/quantity.core';
import { formatDashboardDateTime } from '@/lib/dashboard/dateFormat';
import { movementReasonBadge } from './movementReasonBadge';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';

// ARGUS #1107: the movement card must use the dashboard's single day-first,
// 24-hour timestamp style, not its own 12-hour formatter.
function formatDateTime(value: string) {
  return formatDashboardDateTime(value);
}

export function RecentStockMovementsCard() {
  const { data, isLoading, isError, isFetching, refetch } = useRecentMovements();
  const movements = data?.data ?? [];

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between">
        <div>
          <CardTitle className="text-base font-semibold text-espresso">Recent Stock Movements</CardTitle>
          <p className="mt-1 text-sm text-sand-ink">Latest stock adjustments, receipts, and returns.</p>
        </div>
        <Link href="/stock-control/movements" className="text-xs text-terracotta hover:underline">
          View audit →
        </Link>
      </CardHeader>
      <CardContent className="px-0">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>When</TableHead>
              <TableHead>SKU</TableHead>
              <TableHead>Reason</TableHead>
              <TableHead className="text-right">Delta</TableHead>
              <TableHead>Actor</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {isError ? (
              <TableRow>
                <TableCell colSpan={5} className="py-10 text-center">
                  <p className="font-medium text-red-700">Stock movements could not be loaded.</p>
                  <p className="mt-1 text-sm text-red-600">
                    This is a feed error, not an empty movement log.
                  </p>
                  <Button
                    variant="outline"
                    size="sm"
                    className="mt-3 border-red-300 text-red-700 hover:bg-red-50"
                    onClick={() => void refetch()}
                    disabled={isFetching}
                  >
                    <RefreshCw className={`mr-2 h-4 w-4 ${isFetching ? 'animate-spin' : ''}`} />
                    Retry
                  </Button>
                </TableCell>
              </TableRow>
            ) : isLoading
              ? Array.from({ length: 5 }).map((_, index) => (
                  <TableRow key={index}>
                    <TableCell><Skeleton className="h-4 w-20" /></TableCell>
                    <TableCell><Skeleton className="h-4 w-16" /></TableCell>
                    <TableCell><Skeleton className="h-5 w-24" /></TableCell>
                    <TableCell className="text-right"><Skeleton className="ml-auto h-4 w-10" /></TableCell>
                    <TableCell><Skeleton className="h-4 w-24" /></TableCell>
                  </TableRow>
                ))
              : movements.length === 0
                ? (
                    <TableRow>
                      <TableCell colSpan={5} className="py-10 text-center text-sm text-sand-ink">
                        No stock movements recorded yet.
                      </TableCell>
                    </TableRow>
                  )
                : movements.map((movement) => {
                    const badge = movementReasonBadge(movement.reason);
                    const positive = movement.quantityDelta > 0;

                    return (
                      <TableRow key={movement.id}>
                        <TableCell className="text-sm text-espresso">{formatDateTime(movement.createdAt)}</TableCell>
                        <TableCell className="font-mono text-sm">{movement.variant.sku}</TableCell>
                        <TableCell>
                          <Badge variant="secondary" className={badge.className}>
                            {badge.label}
                          </Badge>
                        </TableCell>
                        <TableCell className="text-right">
                          <span className={positive ? 'font-medium text-green-600' : 'font-medium text-red-600'}>
                            {positive ? '+' : ''}
                            {formatQuantityWithUnit(
                              movement.quantityDelta,
                              movement.variant.unitShortLabel,
                            )}
                          </span>
                        </TableCell>
                        <TableCell className="text-sm text-sand-ink">
                          {stockActorLabel(movement.actor)}
                        </TableCell>
                      </TableRow>
                    );
                  })}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  );
}
