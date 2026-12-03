'use client';

import { useState } from 'react';
import Link from 'next/link';
import { AlertTriangle, ArrowRight, ChevronLeft, ChevronRight, RefreshCw } from 'lucide-react';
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
import { useDeliveries } from '@/hooks/delivery';
import { summarizeFailedDeliveries } from '@/lib/delivery/failedQueue';
import { formatRupee } from '@/lib/format';

/** Rows per page; the queue itself is paginated, never truncated (ARGUS #1207). */
const PAGE_SIZE = 50;

function formatDate(value?: string | null) {
  if (!value) return '-';
  return new Date(value).toLocaleString('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

export function FailedDeliveriesClient() {
  const [page, setPage] = useState(1);
  // One paginated query over both recoverable statuses. The KPI totals come
  // from the server aggregate for the whole queue, not this page (ARGUS #1207).
  const queue = useDeliveries({
    statuses: 'FAILED,RETURNED',
    includeRecoverySummary: '1',
    page,
    limit: PAGE_SIZE,
  });

  const rows = queue.data?.items ?? [];
  const summary = queue.data?.recoverySummary ?? summarizeFailedDeliveries(rows);
  const isLoading = queue.isLoading;
  const isError = queue.isError;
  const error = queue.error;
  const total = queue.data?.total ?? 0;
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const firstRow = total === 0 ? 0 : (page - 1) * PAGE_SIZE + 1;
  const lastRow = Math.min(page * PAGE_SIZE, total);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold text-espresso">
            Failed Deliveries &amp; Recovery
          </h1>
          <p className="mt-1 font-body text-sm text-sand-ink">
            Failed and returned parcels waiting for a recovery action. Open a delivery to log a
            follow-up, reschedule or redeliver it.
          </p>
        </div>
        <Button variant="outline" asChild className="border-mist font-body text-espresso">
          <Link href="/reports/recovery-staff-performance">
            View staff performance
            <ArrowRight className="ml-1 h-4 w-4" />
          </Link>
        </Button>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard label="Queue total" value={String(summary.total)} />
        <StatCard label="Failed" value={String(summary.failed)} />
        <StatCard label="Returned" value={String(summary.returned)} />
        <StatCard label="COD at risk" value={formatRupee(summary.codTotal)} />
      </div>

      {total > 0 && (
        <p className="font-body text-xs text-sand-ink">
          Showing deliveries {firstRow}-{lastRow} of {total}.
        </p>
      )}

      {isLoading && (
        <div className="space-y-2">
          {Array.from({ length: 5 }).map((_, index) => (
            <Skeleton key={index} className="h-12 w-full" />
          ))}
        </div>
      )}

      {!isLoading && isError && (
        <div
          role="alert"
          className="flex flex-col items-center gap-3 rounded-lg border border-terracotta/30 bg-terracotta/10 px-4 py-6 text-center font-body text-sm text-terracotta"
        >
          <p>
            Could not load the recovery queue:{' '}
            {error instanceof Error ? error.message : 'unknown error'}
          </p>
          <Button
            variant="outline"
            size="sm"
            className="border-terracotta/30 bg-white text-terracotta hover:bg-terracotta/10"
            onClick={() => void queue.refetch()}
            disabled={queue.isFetching}
            data-testid="failed-deliveries-retry"
          >
            <RefreshCw className={`mr-2 h-4 w-4 ${queue.isFetching ? 'animate-spin' : ''}`} />
            {queue.isFetching ? 'Retrying…' : 'Retry'}
          </Button>
        </div>
      )}

      {!isLoading && !isError && rows.length === 0 && (
        <div className="rounded-lg border border-dashed border-mist bg-pearl py-16 text-center">
          <AlertTriangle className="mx-auto h-8 w-8 text-mist-ink" />
          <p className="mt-3 font-display text-base text-espresso">
            No failed or returned deliveries
          </p>
          <p className="mt-1 font-body text-sm text-sand-ink">
            Failed and returned parcels will appear here for recovery.
          </p>
        </div>
      )}

      {!isLoading && !isError && rows.length > 0 && (
        <Card className="border-mist">
          <CardHeader>
            <CardTitle className="font-display text-espresso">Recovery Queue</CardTitle>
          </CardHeader>
          <CardContent className="overflow-x-auto p-0">
            <Table>
              <TableHeader>
                <TableRow className="bg-linen/40">
                  <TableHead className="text-espresso">Order</TableHead>
                  <TableHead className="text-espresso">Customer</TableHead>
                  <TableHead className="text-espresso">Status</TableHead>
                  <TableHead className="text-espresso">Failure reason</TableHead>
                  <TableHead className="text-right text-espresso">COD</TableHead>
                  <TableHead className="text-espresso">Dispatched</TableHead>
                  <TableHead className="text-right text-espresso">Action</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((row) => (
                  <TableRow key={row.id}>
                    <TableCell className="font-mono text-xs text-espresso">
                      {row.orderRef}
                    </TableCell>
                    <TableCell className="font-body text-sm">
                      {row.address?.fullName ?? row.customer?.name ?? '-'}
                    </TableCell>
                    <TableCell>
                      <Badge
                        variant="outline"
                        className={
                          row.status === 'FAILED' ? 'text-terracotta' : 'text-sand-ink'
                        }
                      >
                        {row.status === 'FAILED' ? 'Failed' : 'Returned'}
                      </Badge>
                    </TableCell>
                    <TableCell className="max-w-xs truncate font-body text-xs text-sand-ink">
                      {row.failureReason ?? '-'}
                    </TableCell>
                    <TableCell className="text-right font-mono text-xs">
                      {formatRupee(row.codAmount)}
                    </TableCell>
                    <TableCell className="font-body text-xs text-sand-ink">
                      {formatDate(row.dispatchedAt)}
                    </TableCell>
                    <TableCell className="text-right">
                      <Button size="sm" variant="outline" asChild className="border-mist">
                        <Link href={`/delivery/${row.id}`}>Open recovery</Link>
                      </Button>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}

      {!isLoading && !isError && totalPages > 1 && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="font-body text-sm text-sand-ink">
            Page {page} of {totalPages}
          </p>
          <div className="flex gap-2">
            <Button
              variant="outline"
              size="sm"
              className="border-mist"
              disabled={page <= 1}
              onClick={() => setPage((current) => Math.max(1, current - 1))}
            >
              <ChevronLeft className="mr-1 h-4 w-4" />
              Previous
            </Button>
            <Button
              variant="outline"
              size="sm"
              className="border-mist"
              disabled={page >= totalPages}
              onClick={() => setPage((current) => Math.min(totalPages, current + 1))}
            >
              Next
              <ChevronRight className="ml-1 h-4 w-4" />
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}

function StatCard({ label, value }: { label: string; value: string }) {
  return (
    <Card className="border-mist">
      <CardContent className="p-4">
        <p className="font-body text-xs uppercase tracking-wide text-mist-ink">{label}</p>
        <p className="mt-1 font-display text-xl font-semibold text-espresso">{value}</p>
      </CardContent>
    </Card>
  );
}
