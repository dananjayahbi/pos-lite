'use client';

import { useCallback, useState } from 'react';
import Link from 'next/link';
import { Download, PackageCheck, ChevronLeft, ChevronRight, AlertTriangle, RefreshCw } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { useLowStockVariants } from '@/hooks/useLowStockVariants';
import { formatRupee } from '@/lib/format';
import { formatQuantityWithUnit } from '@/lib/units/quantity.core';
import {
  lowStockBadgeLabel,
  lowStockErrorMessage,
  resolveLowStockViewState,
} from '@/components/stock-control/lowStockState';
import { resolveLowStockShortfall } from '@/lib/inventory/lowStockShortfall';
import {
  LOW_STOCK_OVERRIDE_MAX,
  lowStockThresholdCellLabel,
  lowStockThresholdRuleLabel,
  parseLowStockOverrideInput,
  resolveEffectiveLowStockThreshold,
} from '@/lib/inventory/lowStockThreshold';

interface LowStockListProps {
  permissions: string[];
}

export function LowStockList({ permissions }: LowStockListProps) {
  const [page, setPage] = useState(1);
  const [limit] = useState(25);
  const [useOverride, setUseOverride] = useState(false);
  // ARGUS #216: keep the raw text so the field can be emptied, and allow 0.
  const [thresholdOverrideInput, setThresholdOverrideInput] = useState('5');
  const [exporting, setExporting] = useState(false);

  const overrideParse = parseLowStockOverrideInput(thresholdOverrideInput);
  const threshold = useOverride ? overrideParse.threshold : undefined;

  const { data, isLoading, isError, error, isFetching, refetch } = useLowStockVariants({ page, limit, threshold });

  const variants = data?.data ?? [];
  const meta = data?.meta;
  const total = meta?.total ?? 0;
  const totalPages = meta?.totalPages ?? 1;

  const canView = permissions.includes('stock:view');

  // ARGUS #213: resolve the state explicitly so a failed feed can never render
  // the healthy "all variants are adequately stocked" copy.
  const viewState = resolveLowStockViewState({
    hasPermission: canView,
    isError,
    isLoading,
    variantCount: variants.length,
  });
  const badgeLabel = lowStockBadgeLabel(viewState, total);

  const handleExport = useCallback(async () => {
    setExporting(true);
    try {
      const params = new URLSearchParams({ format: 'csv' });
      if (threshold != null) params.set('threshold', String(threshold));
      const res = await fetch(`/api/store/stock-control/low-stock?${params}`);
      if (!res.ok) throw new Error('Export failed');
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      const today = new Date().toISOString().split('T')[0];
      a.download = `low-stock-${today}.csv`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      toast.success('CSV exported successfully');
    } catch {
      toast.error('Failed to export CSV');
    } finally {
      setExporting(false);
    }
  }, [threshold]);

  if (!canView) {
    return (
      <div className="flex h-64 items-center justify-center">
        <p className="font-body text-sm text-mist-ink">You do not have permission to view stock data.</p>
      </div>
    );
  }

  return (
    <div className="space-y-6 p-6">
      {/* Breadcrumb */}
      <nav className="font-body text-sm text-mist-ink">
        <Link href="/" className="hover:text-espresso">
          Dashboard
        </Link>
        <span className="mx-2">→</span>
        <Link href="/stock-control" className="hover:text-espresso">
          Stock Control
        </Link>
        <span className="mx-2">→</span>
        <span className="text-espresso">Low Stock</span>
      </nav>

      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="flex items-center gap-3">
            <h1 className="font-display text-2xl font-bold text-espresso">Low Stock Variants</h1>
            {badgeLabel !== null && (
              <Badge
                variant="secondary"
                className={
                  viewState === 'error'
                    ? 'bg-mist/40 text-espresso/70 hover:bg-mist/40'
                    : 'bg-amber-100 text-amber-800 hover:bg-amber-100'
                }
                aria-label={
                  viewState === 'error' ? 'Low stock count unavailable' : `${total} low stock variants`
                }
              >
                {badgeLabel}
              </Badge>
            )}
          </div>
          <p className="mt-1 font-body text-sm text-mist-ink">
            {useOverride && overrideParse.error
              ? 'Fix the override threshold to apply it.'
              : `Variants ${lowStockThresholdRuleLabel(threshold)} - sorted by urgency.`}
          </p>
        </div>
        <Button
          variant="outline"
          className="border-sand text-espresso"
          onClick={handleExport}
          disabled={
            exporting ||
            viewState !== 'list' ||
            total === 0 ||
            (useOverride && Boolean(overrideParse.error))
          }
        >
          <Download className="mr-2 h-4 w-4" />
          {exporting ? 'Exporting…' : 'Export CSV'}
        </Button>
      </div>

      {/* Threshold filter */}
      <div className="flex items-center gap-4 rounded-lg border border-sand/40 bg-white px-4 py-3">
        <label className="flex items-center gap-2 font-body text-sm text-espresso">
          <input
            type="checkbox"
            checked={useOverride}
            onChange={(e) => {
              setUseOverride(e.target.checked);
              setPage(1);
            }}
            className="rounded border-sand"
          />
          Override threshold
        </label>
        {useOverride && (
          <div className="flex items-center gap-2">
            <Input
              type="number"
              min={0}
              max={LOW_STOCK_OVERRIDE_MAX}
              step="any"
              inputMode="decimal"
              aria-label="Low stock threshold override"
              value={thresholdOverrideInput}
              onChange={(e) => {
                // Keep the typed text verbatim; parsing (and the error) is
                // handled by the shared helper so an empty field is not
                // silently replaced with 1.
                setThresholdOverrideInput(e.target.value);
                setPage(1);
              }}
              className="w-24 border-sand"
            />
            {overrideParse.error && (
              <span role="alert" className="font-body text-xs text-red-600">
                {overrideParse.error}
              </span>
            )}
          </div>
        )}
        {!useOverride && (
          <span className="font-body text-xs text-mist-ink">
            Using individual per-variant thresholds
          </span>
        )}
        {useOverride && !overrideParse.error && (
          <span className="font-body text-xs text-mist-ink">
            {overrideParse.threshold === 0
              ? 'Showing only out-of-stock variants'
              : `Override threshold: ${overrideParse.threshold}`}
          </span>
        )}
      </div>

      {/* Table */}
      {viewState === 'loading' ? (
        <div className="space-y-2">
          {Array.from({ length: 5 }).map((_, i) => (
            <Skeleton key={i} className="h-12 w-full" />
          ))}
        </div>
      ) : viewState === 'error' ? (
        <div
          role="alert"
          className="flex flex-col items-center justify-center gap-3 rounded-lg border border-red-200 bg-red-50 py-16"
        >
          <AlertTriangle className="h-12 w-12 text-red-500" />
          <p className="font-body text-lg font-medium text-red-800">Low stock check failed</p>
          <p className="font-body max-w-md text-center text-sm text-red-600">
            {lowStockErrorMessage(error)}
          </p>
          <p className="font-body text-xs text-red-600">
            The low stock count is unknown until the feed loads.
          </p>
          <Button
            variant="outline"
            size="sm"
            className="border-red-200 bg-white text-red-700 hover:bg-red-100"
            onClick={() => refetch()}
            disabled={isFetching}
          >
            <RefreshCw className={`mr-2 h-4 w-4 ${isFetching ? 'animate-spin' : ''}`} />
            {isFetching ? 'Retrying…' : 'Retry'}
          </Button>
        </div>
      ) : viewState === 'empty' ? (
        <div className="flex flex-col items-center justify-center gap-3 rounded-lg border border-green-200 bg-green-50 py-16">
          <PackageCheck className="h-12 w-12 text-green-500" />
          <p className="font-body text-lg font-medium text-green-800">
            All variants are adequately stocked
          </p>
          <p className="font-body text-sm text-green-600">
            No variants are currently {lowStockThresholdRuleLabel(threshold)}.
          </p>
        </div>
      ) : (
        <>
          <div className="overflow-x-auto rounded-lg border border-sand/30 bg-white">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="font-body">Product</TableHead>
                  <TableHead className="font-body">Variant</TableHead>
                  <TableHead className="font-body text-center">Current Stock</TableHead>
                  <TableHead className="font-body text-center">Threshold</TableHead>
                  <TableHead className="font-body text-center">Shortfall</TableHead>
                  <TableHead className="font-body text-right">Retail Price</TableHead>
                  <TableHead className="font-body text-right">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {variants.map((v) => {
                  const isOutOfStock = Number(v.stock_quantity) === 0;
                  // ARGUS #214: the list/shortfall predicate used the override;
                  // show that same effective threshold here.
                  const effectiveThreshold =
                    v.effective_threshold ??
                    resolveEffectiveLowStockThreshold(v.low_stock_threshold, threshold).applied;
                  const shortfall = resolveLowStockShortfall(
                    v.stock_quantity,
                    effectiveThreshold,
                  );
                  return (
                    <TableRow key={v.id}>
                      <TableCell>
                        <div>
                          <p className="font-body text-sm font-medium text-espresso">
                            {v.product_name}
                          </p>
                          <p className="font-body text-xs text-mist-ink">{v.category_name}</p>
                        </div>
                      </TableCell>
                      <TableCell>
                        <p className="font-mono text-sm text-espresso">{v.sku}</p>
                        {(v.form || v.pack_size) && (
                          <p className="font-body text-xs text-mist-ink">
                            {[v.form, v.pack_size].filter(Boolean).join(' / ')}
                          </p>
                        )}
                      </TableCell>
                      <TableCell className="text-center">
                        <Badge
                          variant="secondary"
                          className={
                            isOutOfStock
                              ? 'bg-red-100 text-red-800 hover:bg-red-100'
                              : 'bg-amber-100 text-amber-800 hover:bg-amber-100'
                          }
                        >
                          {formatQuantityWithUnit(
                            Number(v.stock_quantity),
                            v.unit_short_label,
                          )}
                        </Badge>
                      </TableCell>
                      <TableCell className="text-center font-body text-sm text-espresso">
                        {lowStockThresholdCellLabel(v.low_stock_threshold, threshold)}
                        {v.unit_short_label ? ` ${v.unit_short_label}` : ''}
                      </TableCell>
                      <TableCell className="text-center">
                        <span
                          className={`font-body text-sm font-bold ${
                            shortfall.amount === 0 ? 'text-amber-600' : 'text-red-600'
                          }`}
                        >
                          {shortfall.amount > 0
                            ? `${formatQuantityWithUnit(shortfall.amount, v.unit_short_label)} short`
                            : shortfall.label}
                        </span>
                      </TableCell>
                      <TableCell className="text-right font-body text-sm text-espresso">
                        {formatRupee(v.retail_price)}
                      </TableCell>
                      <TableCell className="text-right">
                        <Button variant="outline" size="sm" className="border-sand text-espresso" asChild>
                          <Link href={`/stock-control/adjust?variantId=${v.id}`}>
                            Adjust Stock
                          </Link>
                        </Button>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>

          {/* Pagination */}
          {totalPages > 1 && (
            <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
              <p className="font-body text-sm text-mist-ink">
                Page {page} of {totalPages} ({total} {total === 1 ? 'variant' : 'variants'})
              </p>
              <div className="flex items-center gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  className="border-sand"
                  disabled={page <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                >
                  <ChevronLeft className="h-4 w-4" />
                  Previous
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  className="border-sand"
                  disabled={page >= totalPages}
                  onClick={() => setPage((p) => p + 1)}
                >
                  Next
                  <ChevronRight className="h-4 w-4" />
                </Button>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
