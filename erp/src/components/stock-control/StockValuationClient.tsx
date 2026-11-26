'use client';

import { useState } from 'react';
import Link from 'next/link';
import { ArrowUpDown, Download, Lock, RefreshCw } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Table,
  TableBody,
  TableCell,
  TableFooter,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { usePermissions } from '@/hooks/usePermissions';
import { useGetStockValuation } from '@/hooks/useGetStockValuation';
import { PERMISSIONS } from '@/lib/constants/permissions';
import { formatRupee } from '@/lib/format';
import { formatStockMovementDisplayTimestamp } from '@/lib/stock/movement-timestamp';
import { VALUATION_COST_BASIS_NOTE } from '@/lib/pricing/valuationBasis';
import {
  buildValuationCsv,
  valuationCsvFilename,
} from '@/lib/pricing/valuationCsv.core';
import { valuationRefreshOutcome } from '@/components/stock-control/valuationRefresh';

type SortColumn = 'categoryName' | 'variantCount' | 'retailValue' | 'costValue' | 'marginPercent' | 'share';
type SortDirection = 'asc' | 'desc';

function formatTimestamp(iso: string): string {
  return formatStockMovementDisplayTimestamp(iso);
}

function marginColor(percent: number): string {
  if (percent >= 30) return 'text-green-600';
  if (percent >= 10) return 'text-amber-600';
  return 'text-red-600';
}

export function StockValuationClient() {
  const { hasPermission, isLoading: permLoading } = usePermissions();
  const { data, isLoading, isError, error, refetch } = useGetStockValuation();
  const [sortColumn, setSortColumn] = useState<SortColumn>('retailValue');
  const [sortDirection, setSortDirection] = useState<SortDirection>('desc');
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [isExporting, setIsExporting] = useState(false);

  if (permLoading) {
    return (
      <div className="space-y-6 p-6">
        <Skeleton className="h-8 w-48" />
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {Array.from({ length: 4 }).map((_, i) => (
            <Skeleton key={i} className="h-32 w-full rounded-xl" />
          ))}
        </div>
      </div>
    );
  }

  // ARGUS #185: the valuation API is governed by stock:valuation:view, so the
  // page must use the same gate. product:view_cost_price is a narrower
  // product-editing key (STOCK_CLERK holds it) and let the page render KPI
  // cards that then failed with the API's 403.
  if (!hasPermission(PERMISSIONS.STOCK.viewStockValuation)) {
    return (
      <div className="flex min-h-[60vh] items-center justify-center p-6">
        <Card className="w-full max-w-md text-center">
          <CardHeader>
            <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-sand/30">
              <Lock className="h-6 w-6 text-mist-ink" />
            </div>
            <CardTitle className="font-display text-xl text-espresso">Access Restricted</CardTitle>
          </CardHeader>
          <CardContent>
            <p className="font-body text-sm text-mist-ink">
              You do not have permission to view stock valuation data. Contact your administrator if you need access.
            </p>
            <Link
              href="/stock-control"
              className="mt-4 inline-block font-body text-sm text-espresso underline hover:text-terracotta"
            >
              Back to Stock Control
            </Link>
          </CardContent>
        </Card>
      </div>
    );
  }

  async function handleRefresh() {
    setIsRefreshing(true);
    try {
      // ARGUS #221: invalidation resolves even when the refetch fails. Await
      // the actual refetch result and only confirm success with fresh data.
      const result = await refetch();
      const outcome = valuationRefreshOutcome(result.error);
      if (outcome.ok) {
        toast.success(outcome.message);
      } else {
        toast.error(outcome.message);
      }
    } catch (refreshError) {
      toast.error(
        valuationRefreshOutcome(
          refreshError instanceof Error ? refreshError : null,
        ).message,
      );
    } finally {
      setIsRefreshing(false);
    }
  }

  async function handleExport() {
    // ARGUS #223: export the snapshot on screen, not a fresh live query, so the
    // file and the cards cannot disagree inside the 5-minute cache window.
    if (!valuation) {
      toast.error('No valuation snapshot to export');
      return;
    }

    setIsExporting(true);
    try {
      const csv = buildValuationCsv(valuation);
      const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = valuationCsvFilename(valuation.calculatedAt);
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      toast.success('Valuation report exported');
    } catch {
      toast.error('Failed to export valuation report');
    } finally {
      setIsExporting(false);
    }
  }

  function handleSort(column: SortColumn) {
    if (sortColumn === column) {
      setSortDirection((d) => (d === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortColumn(column);
      setSortDirection('desc');
    }
  }

  const valuation = data?.data;
  const totalRetail = valuation?.retailValue ?? 0;

  const sortedCategories = valuation
    ? [...valuation.categoryBreakdown]
        .map((cat) => {
          const mp = cat.retailValue > 0 ? ((cat.retailValue - cat.costValue) / cat.retailValue) * 100 : 0;
          const share = totalRetail > 0 ? (cat.retailValue / totalRetail) * 100 : 0;
          return { ...cat, marginPercent: mp, share };
        })
        .sort((a, b) => {
          const aVal = a[sortColumn];
          const bVal = b[sortColumn];
          if (typeof aVal === 'string' && typeof bVal === 'string') {
            return sortDirection === 'asc' ? aVal.localeCompare(bVal) : bVal.localeCompare(aVal);
          }
          const aNum = Number(aVal);
          const bNum = Number(bVal);
          return sortDirection === 'asc' ? aNum - bNum : bNum - aNum;
        })
    : [];

  return (
    <div className="space-y-6 p-6">
      {/* Breadcrumb */}
      <nav className="font-body text-sm text-mist-ink">
        <Link href="/stock-control" className="hover:text-espresso">
          Stock Control
        </Link>
        <span className="mx-2">→</span>
        <span className="text-espresso">Stock Valuation</span>
      </nav>

      {/* Header */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="font-display text-2xl font-semibold text-espresso">Stock Valuation</h1>
          {valuation && (
            <p className="mt-1 font-body text-sm text-mist-ink">
              {isError ? 'Last successful snapshot:' : 'As of'}{' '}
              {formatTimestamp(valuation.calculatedAt)}
            </p>
          )}
        </div>
        <div className="flex gap-2">
          <Button variant="outline" size="sm" onClick={handleRefresh} disabled={isRefreshing || isLoading}>
            <RefreshCw className={`mr-2 h-4 w-4 ${isRefreshing ? 'animate-spin' : ''}`} />
            {isRefreshing ? 'Recalculating…' : 'Refresh'}
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={handleExport}
            disabled={isExporting || isLoading || !valuation}
            title={
              !valuation
                ? 'No valuation snapshot yet - use Refresh to build one.'
                : undefined
            }
          >
            <Download className="mr-2 h-4 w-4" />
            {isExporting ? 'Exporting…' : 'Export CSV'}
          </Button>
        </div>
      </div>

      {/* Error state */}
      {isError && (
        <Card className="border-red-200 bg-red-50">
          <CardContent className="py-6">
            <p className="font-body text-sm text-red-700">
              {error instanceof Error ? error.message : 'Failed to load stock valuation data.'}
            </p>
          </CardContent>
        </Card>
      )}

      {/* No snapshot: Export stays disabled until Refresh builds one. */}
      {!isLoading && !valuation && !isError && (
        <p className="font-body text-sm text-mist-ink">
          No stock valuation snapshot is available yet. Use Refresh to build one before
          exporting.
        </p>
      )}

      {/* KPI cards */}
      {isLoading ? (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
          {Array.from({ length: 5 }).map((_, i) => (
            <Skeleton key={i} className="h-32 w-full rounded-xl" />
          ))}
        </div>
      ) : valuation ? (
        <>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="font-body text-sm font-medium text-mist-ink">
                  Till Value (Incl. Tax)
                </CardTitle>
              </CardHeader>
              <CardContent>
                <p className="font-display text-2xl font-semibold text-espresso">
                  {formatRupee(valuation.retailValueInclTax)}
                </p>
                <p className="mt-1 font-body text-xs text-mist-ink">
                  Retail excl. tax {formatRupee(valuation.retailValue)}
                </p>
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="font-body text-sm font-medium text-mist-ink">
                  VAT / SSCL
                </CardTitle>
              </CardHeader>
              <CardContent>
                <p className="font-display text-2xl font-semibold text-espresso">
                  {formatRupee(valuation.taxAmount)}
                </p>
                <p className="mt-1 font-body text-xs text-mist-ink">
                  VAT {formatRupee(valuation.vatAmount)}
                  {valuation.ssclAmount > 0 ? ` · SSCL ${formatRupee(valuation.ssclAmount)}` : ''}
                </p>
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="font-body text-sm font-medium text-mist-ink">
                  Total Cost Value (at current cost)
                </CardTitle>
              </CardHeader>
              <CardContent>
                <p className="font-display text-2xl font-semibold text-espresso">
                  {formatRupee(valuation.totalCostValue ?? valuation.costValue)}
                </p>
                <p className="mt-1 font-body text-xs text-mist-ink">
                  Products {formatRupee(valuation.costValue)} + raw materials{' '}
                  {formatRupee(valuation.rawMaterialValue ?? 0)}
                </p>
                <p className="mt-1 font-body text-xs text-mist-ink">
                  {VALUATION_COST_BASIS_NOTE}
                </p>
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="font-body text-sm font-medium text-mist-ink">Estimated Gross Margin</CardTitle>
              </CardHeader>
              <CardContent>
                <p className={`font-display text-2xl font-semibold ${marginColor(valuation.estimatedMarginPercent)}`}>
                  {valuation.estimatedMarginPercent.toFixed(2)}%
                </p>
                <p className="mt-1 font-body text-xs text-mist-ink">
                  {formatRupee(valuation.estimatedMargin)} on retail excl. tax
                </p>
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="font-body text-sm font-medium text-mist-ink">Variants in Stock</CardTitle>
              </CardHeader>
              <CardContent>
                <p className="font-display text-2xl font-semibold text-espresso">
                  {valuation.variantCount.toLocaleString()}
                </p>
                <p className="mt-1 font-body text-xs text-mist-ink">Active product variants holding stock</p>
              </CardContent>
            </Card>
          </div>

          {/* Info note */}
          <div className="rounded-lg border border-sand bg-linen px-4 py-3">
            <p className="font-body text-xs text-mist-ink">
              Retail prices are shown excluding tax. The till value adds VAT/SSCL per line
              using each product&apos;s tax rule; exempt products add nothing. Actual margins may
              differ due to discounts, promotions, or price changes.
            </p>
          </div>

          {/* Category Breakdown */}
          <div>
            <h2 className="mb-4 font-display text-lg font-semibold text-espresso">Category Breakdown</h2>
            <div className="overflow-x-auto rounded-lg border border-sand/30 bg-white">
              <Table>
                <TableHeader>
                  <TableRow className="bg-pearl">
                    <TableHead>
                      <button
                        type="button"
                        className="flex items-center gap-1 font-body text-xs font-medium text-mist-ink hover:text-espresso"
                        onClick={() => handleSort('categoryName')}
                      >
                        Category <ArrowUpDown className="h-3 w-3" />
                      </button>
                    </TableHead>
                    <TableHead className="text-right">
                      <button
                        type="button"
                        className="ml-auto flex items-center gap-1 font-body text-xs font-medium text-mist-ink hover:text-espresso"
                        onClick={() => handleSort('variantCount')}
                      >
                        Variants in Stock <ArrowUpDown className="h-3 w-3" />
                      </button>
                    </TableHead>
                    <TableHead className="text-right">
                      <button
                        type="button"
                        className="ml-auto flex items-center gap-1 font-body text-xs font-medium text-mist-ink hover:text-espresso"
                        onClick={() => handleSort('retailValue')}
                      >
                        Retail (Excl. Tax) <ArrowUpDown className="h-3 w-3" />
                      </button>
                    </TableHead>
                    <TableHead className="text-right font-body text-xs font-medium text-mist-ink">
                      Tax
                    </TableHead>
                    <TableHead className="text-right font-body text-xs font-medium text-mist-ink">
                      Retail (Incl. Tax)
                    </TableHead>
                    <TableHead className="text-right">
                      <button
                        type="button"
                        className="ml-auto flex items-center gap-1 font-body text-xs font-medium text-mist-ink hover:text-espresso"
                        onClick={() => handleSort('costValue')}
                      >
                        Cost Value (at current cost) <ArrowUpDown className="h-3 w-3" />
                      </button>
                    </TableHead>
                    <TableHead className="text-right">
                      <button
                        type="button"
                        className="ml-auto flex items-center gap-1 font-body text-xs font-medium text-mist-ink hover:text-espresso"
                        onClick={() => handleSort('marginPercent')}
                      >
                        Margin % <ArrowUpDown className="h-3 w-3" />
                      </button>
                    </TableHead>
                    <TableHead className="text-right">
                      <button
                        type="button"
                        className="ml-auto flex items-center gap-1 font-body text-xs font-medium text-mist-ink hover:text-espresso"
                        onClick={() => handleSort('share')}
                      >
                        Share of Total <ArrowUpDown className="h-3 w-3" />
                      </button>
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {sortedCategories.length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={8} className="py-8 text-center font-body text-sm text-mist-ink">
                        No category data available
                      </TableCell>
                    </TableRow>
                  ) : (
                    sortedCategories.map((cat) => (
                      <TableRow key={cat.categoryId}>
                        <TableCell className="font-body text-sm font-medium text-espresso">{cat.categoryName}</TableCell>
                        <TableCell className="text-right font-mono text-sm text-espresso">{cat.variantCount}</TableCell>
                        <TableCell className="text-right font-mono text-sm text-espresso">
                          {formatRupee(cat.retailValue)}
                        </TableCell>
                        <TableCell className="text-right font-mono text-sm text-espresso">
                          {formatRupee(cat.taxAmount)}
                        </TableCell>
                        <TableCell className="text-right font-mono text-sm text-espresso">
                          {formatRupee(cat.retailValueInclTax)}
                        </TableCell>
                        <TableCell className="text-right font-mono text-sm text-espresso">
                          {formatRupee(cat.costValue)}
                        </TableCell>
                        <TableCell className={`text-right font-mono text-sm ${marginColor(cat.marginPercent)}`}>
                          {cat.marginPercent.toFixed(2)}%
                        </TableCell>
                        <TableCell className="text-right">
                          <div className="flex items-center justify-end gap-2">
                            <span className="font-mono text-sm text-espresso">{cat.share.toFixed(2)}%</span>
                            <div className="h-2 w-16 overflow-hidden rounded-full bg-sand/30">
                              <div
                                className="h-full rounded-full bg-espresso"
                                style={{ width: `${Math.min(cat.share, 100)}%` }}
                              />
                            </div>
                          </div>
                        </TableCell>
                      </TableRow>
                    ))
                  )}
                </TableBody>
                {sortedCategories.length > 0 && valuation && (
                  <TableFooter>
                    <TableRow className="bg-linen/60 font-semibold">
                      <TableCell className="font-body text-sm text-espresso">
                        Total
                      </TableCell>
                      <TableCell className="text-right font-mono text-sm text-espresso">
                        {valuation.variantCount}
                      </TableCell>
                      <TableCell className="text-right font-mono text-sm text-espresso">
                        {formatRupee(valuation.retailValue)}
                      </TableCell>
                      <TableCell className="text-right font-mono text-sm text-espresso">
                        {formatRupee(valuation.taxAmount)}
                      </TableCell>
                      <TableCell className="text-right font-mono text-sm text-espresso">
                        {formatRupee(valuation.retailValueInclTax)}
                      </TableCell>
                      <TableCell className="text-right font-mono text-sm text-espresso">
                        {formatRupee(valuation.costValue)}
                      </TableCell>
                      <TableCell className="text-right font-mono text-sm text-espresso">
                        {valuation.estimatedMarginPercent.toFixed(2)}%
                      </TableCell>
                      <TableCell className="text-right font-mono text-sm text-espresso">
                        {valuation.retailValue > 0 ? '100.00%' : '0.00%'}
                      </TableCell>
                    </TableRow>
                  </TableFooter>
                )}
              </Table>
            </div>
            <p className="mt-2 font-body text-xs text-mist-ink">
              The KPI cards and this totals row are column sums of the same
              category snapshot, so the table and cards cannot disagree.
            </p>
          </div>
        </>
      ) : null}
    </div>
  );
}
