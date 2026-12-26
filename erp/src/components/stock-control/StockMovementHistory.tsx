'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import {
  ArrowDown,
  ArrowUp,
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  Download,
  Loader2,
  PackageSearch,
  RefreshCw,
  Search,
  ShieldX,
  X,
} from 'lucide-react';
import {
  STOCK_MOVEMENT_REASONS,
  STOCK_MOVEMENT_REASON_BADGE_VARIANT,
  STOCK_MOVEMENT_REASON_DOT_COLOR,
  STOCK_MOVEMENT_REASON_LABELS,
  isStockMovementReason,
  parseStockMovementReasons,
  serializeStockMovementReasons,
  stockMovementReasonLabel,
  toggleStockMovementReason,
  type StockMovementReasonValue,
} from '@/lib/constants/stock-movement';
import { mergeSearchParams } from '@/lib/urlUtils';
import { useGlobalStockMovements } from '@/hooks/useGlobalStockMovements';
import { useStockActors } from '@/hooks/useStockActors';
import { stockActorLabel } from '@/lib/stock/actor-label';
import { resolveStockMovementSource } from '@/lib/stock/movement-source';
import { formatStockMovementDisplayTimestamp } from '@/lib/stock/movement-timestamp';
import { formatQuantityWithUnit } from '@/lib/units/quantity.core';
import { movementDateRangeError } from '@/lib/stock/movement-date-range';
import { formatVariantLabel, VARIANT_LABEL_SEPARATOR } from '@/lib/products/variant-label';
import { staffDisplayName } from '@/lib/utils/staff-name';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { toast } from 'sonner';

// ── Constants ────────────────────────────────────────────────────────────────

const ALL_REASONS = [...STOCK_MOVEMENT_REASONS];
const PAGE_SIZE = 25;

function getDefaultFrom(): string {
  const d = new Date();
  d.setDate(d.getDate() - 30);
  return d.toISOString().slice(0, 10);
}

function truncate(text: string, max: number): string {
  return text.length > max ? text.slice(0, max) + '…' : text;
}

/** Local calendar date (`YYYY-MM-DD`), used for an open-ended export filename. */
function localToday(): string {
  const d = new Date();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${d.getFullYear()}-${month}-${day}`;
}

// ── Component ────────────────────────────────────────────────────────────────

interface StockMovementHistoryProps {
  permissions: string[];
}

export function StockMovementHistory({ permissions }: StockMovementHistoryProps) {
  const router = useRouter();
  const searchParams = useSearchParams();

  // ── Permission guard ───────────────────────────────────────────────────────
  if (!permissions.includes('stock:view')) {
    return (
      <div className="flex min-h-[60vh] items-center justify-center p-8">
        <Card className="max-w-md">
          <CardContent className="flex flex-col items-center gap-4 pt-6 text-center">
            <ShieldX className="h-12 w-12 text-mist-ink" />
            <h2 className="font-display text-xl text-espresso">Access Denied</h2>
            <p className="text-sm text-mist-ink">You don&apos;t have permission to view stock movements.</p>
            <Button variant="outline" asChild>
              <Link href="/stock-control">Back to Stock Control</Link>
            </Button>
          </CardContent>
        </Card>
      </div>
    );
  }

  return <StockMovementHistoryInner />;
}

function StockMovementHistoryInner() {
  const router = useRouter();
  const searchParams = useSearchParams();

  // ── Read filters from URL ──────────────────────────────────────────────────
  const page = Number(searchParams.get('page') ?? '1');
  const from = searchParams.get('from') ?? getDefaultFrom();
  const to = searchParams.get('to') ?? '';
  // ARGUS #204: an inverted range can never match, so say so instead of
  // showing the ordinary empty result.
  const dateRangeError = movementDateRangeError(from, to);
  const reasonsParam = searchParams.get('reasons');
  const search = searchParams.get('search') ?? '';
  const actorId = searchParams.get('actorId') ?? '';
  const sortOrder = (searchParams.get('sortOrder') as 'asc' | 'desc') ?? 'desc';

  const selectedReasons = useMemo(
    () => new Set<StockMovementReasonValue>(parseStockMovementReasons(reasonsParam)),
    [reasonsParam],
  );
  // ARGUS #183: serialize through the shared 13-reason config. `null` means
  // "every reason", so a partial URL never drops the newer enum members when
  // the operator toggles a chip.
  const reasonFilter = useMemo(
    () => serializeStockMovementReasons(selectedReasons),
    [selectedReasons],
  );

  // ── Local state for debounced search ───────────────────────────────────────
  const [searchInput, setSearchInput] = useState(search);
  const debounceRef = useRef<ReturnType<typeof setTimeout>>(undefined);

  useEffect(() => {
    setSearchInput(search);
  }, [search]);

  const updateParams = useCallback(
    (updates: Record<string, string | null>) => {
      const qs = mergeSearchParams(searchParams, updates);
      router.push(`/stock-control/movements${qs ? `?${qs}` : ''}`);
    },
    [router, searchParams],
  );

  const handleSearchChange = useCallback(
    (value: string) => {
      setSearchInput(value);
      if (debounceRef.current) clearTimeout(debounceRef.current);
      debounceRef.current = setTimeout(() => {
        updateParams({ search: value || null, page: '1' });
      }, 300);
    },
    [updateParams],
  );

  // ── Data fetching ──────────────────────────────────────────────────────────
  const filters = useMemo(
    () => ({
      page,
      limit: PAGE_SIZE,
      from: from || undefined,
      to: to || undefined,
      reasons: reasonFilter ?? undefined,
      search: search || undefined,
      actorId: actorId || undefined,
      sortOrder,
    }),
    [page, from, to, reasonFilter, search, actorId, sortOrder],
  );

  const { data, isLoading, isError, error, isFetching, refetch } = useGlobalStockMovements(filters);
  const { data: actorsData } = useStockActors();

  const movements = data?.data ?? [];
  const meta = data?.meta;
  const actors = actorsData?.data ?? [];

  // ARGUS #1156: an out-of-range ?page (e.g. a stale link to page 9 of 2)
  // used to render "Showing 201-75 of 75" over an empty ledger. Clamp to the
  // last real page - once the count is known, rewrite the URL so the next
  // fetch returns that page's rows instead of an empty slice.
  useEffect(() => {
    if (!meta || dateRangeError) return;
    if (meta.totalPages > 0 && page > meta.totalPages) {
      updateParams({ page: String(meta.totalPages) });
    }
  }, [meta, page, dateRangeError, updateParams]);

  // ── CSV export ─────────────────────────────────────────────────────────────
  const [exporting, setExporting] = useState(false);

  const handleExport = useCallback(async () => {
    if (dateRangeError) {
      toast.error(dateRangeError);
      return;
    }
    setExporting(true);
    try {
      const params = new URLSearchParams();
      if (from) params.set('from', from);
      if (to) params.set('to', to);
      if (reasonFilter) params.set('reasons', reasonFilter);
      if (search) params.set('search', search);
      if (actorId) params.set('actorId', actorId);
      params.set('sortOrder', sortOrder);
      params.set('format', 'csv');

      const res = await fetch(`/api/store/stock-control/movements?${params}`);
      if (!res.ok) {
        // ARGUS #202: never stop the spinner silently. Surface the server's
        // message when it sent one (permission, bad filter, export failure).
        let message = 'Failed to export stock movements';
        try {
          const body = (await res.json()) as { error?: { message?: string } };
          if (body?.error?.message) message = body.error.message;
        } catch {
          // Non-JSON error body - keep the generic message.
        }
        throw new Error(message);
      }

      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download =
        from || to
          ? // ARGUS #1158: an empty `to` used to leave the filename ending in
            // "to-". Name the open end "today" so it stays a complete range.
            `stock-movements-${from || 'start'}-to-${to || localToday()}.csv`
          : 'stock-movements-all.csv';
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      toast.success('Stock movements exported');
    } catch (error) {
      toast.error(
        error instanceof Error && error.message
          ? error.message
          : 'Failed to export stock movements',
      );
    } finally {
      setExporting(false);
    }
  }, [from, to, reasonFilter, search, actorId, sortOrder, dateRangeError]);

  // ── Reason chip toggle ─────────────────────────────────────────────────────
  const toggleReason = useCallback(
    (reason: StockMovementReasonValue) => {
      updateParams({
        reasons: toggleStockMovementReason(reasonFilter, reason),
        page: '1',
      });
    },
    [reasonFilter, updateParams],
  );

  // ── Sort toggle ────────────────────────────────────────────────────────────
  const toggleSort = useCallback(() => {
    updateParams({ sortOrder: sortOrder === 'desc' ? 'asc' : 'desc' });
  }, [sortOrder, updateParams]);

  // ── Active filters detection ───────────────────────────────────────────────
  const hasNonDefaultFilters =
    from !== getDefaultFrom() ||
    to !== '' ||
    reasonFilter !== null ||
    search !== '' ||
    actorId !== '';

  const clearAllFilters = useCallback(() => {
    router.push('/stock-control/movements');
  }, [router]);

  // ── Pagination helpers ─────────────────────────────────────────────────────
  // ARGUS #1156: derive the range from a clamped page so a stale page number
  // can never produce a negative span; the effect above then syncs the URL.
  const currentPage = meta
    ? Math.min(Math.max(1, meta.page), Math.max(1, meta.totalPages))
    : page;
  const startItem = meta && meta.total > 0 ? (currentPage - 1) * meta.limit + 1 : 0;
  const endItem = meta && meta.total > 0 ? Math.min(currentPage * meta.limit, meta.total) : 0;
  const selectedActor = actors.find((actor) => actor.id === actorId);

  // ── Render ─────────────────────────────────────────────────────────────────
  return (
    <div className="space-y-6 p-6 md:p-8">
      {/* Breadcrumb */}
      <nav className="flex items-center gap-1.5 text-sm text-mist-ink">
        <Link href="/" className="hover:text-espresso transition-colors">Dashboard</Link>
        <span>/</span>
        <Link href="/stock-control" className="hover:text-espresso transition-colors">Stock Control</Link>
        <span>/</span>
        <span className="text-espresso">Movement History</span>
      </nav>

      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="font-display text-2xl font-semibold text-espresso">Stock Movement History</h1>
          <p className="mt-1 font-body text-sm text-mist-ink">View and export all stock movements across your inventory.</p>
        </div>
        <Button variant="outline" onClick={handleExport} disabled={exporting || Boolean(dateRangeError)}>
          {exporting ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Download className="mr-2 h-4 w-4" />}
          Export CSV
        </Button>
      </div>

      {actors.length > 0 && (
        <Card className="bg-pearl">
          <CardContent className="space-y-3 pt-5">
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <p className="text-sm font-medium text-espresso">People changing stock</p>
                <p className="mt-1 text-xs text-mist-ink">
                  {actors.length} staff member{actors.length === 1 ? '' : 's'} appear in the stock audit trail.
                </p>
              </div>
              {actorId && (
                <Badge variant="secondary" className="w-fit">
                  Filtered to {selectedActor ? staffDisplayName(selectedActor.email) : actorId}
                </Badge>
              )}
            </div>
            <div className="flex flex-wrap gap-2">
              {actors.slice(0, 8).map((actor) => {
                const active = actor.id === actorId;
                return (
                  <button
                    key={actor.id}
                    onClick={() => updateParams({ actorId: active ? null : actor.id, page: '1' })}
                    className={`rounded-full border px-3 py-1 text-xs transition-colors ${
                      active
                        ? 'border-terracotta bg-white text-espresso'
                        : 'border-mist/50 bg-linen/50 text-mist-ink hover:text-espresso'
                    }`}
                  >
                    {staffDisplayName(actor.email)}
                  </button>
                );
              })}
              {actors.length > 8 && (
                <span className="rounded-full border border-mist/40 px-3 py-1 text-xs text-mist-ink">
                  +{actors.length - 8} more in filter list
                </span>
              )}
            </div>
          </CardContent>
        </Card>
      )}

      {/* Filter Bar */}
      <Card className="bg-pearl">
        <CardContent className="space-y-4 pt-4">
          {/* Row 1: dates + search + actor */}
          <div className="flex flex-wrap items-end gap-3">
            {/* From */}
            <div className="space-y-1">
              <label className="text-xs font-medium text-mist-ink">From</label>
              <div className="flex items-center gap-1">
                <Input
                  type="date"
                  value={from}
                  onChange={(e) => updateParams({ from: e.target.value || null, page: '1' })}
                  className="h-9 w-40"
                />
                {from && (
                  <button
                    onClick={() => updateParams({ from: null, page: '1' })}
                    className="text-mist-ink hover:text-espresso"
                    aria-label="Clear from date"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            </div>

            {/* To */}
            <div className="space-y-1">
              <label className="text-xs font-medium text-mist-ink">To</label>
              <div className="flex items-center gap-1">
                <Input
                  type="date"
                  value={to}
                  onChange={(e) => updateParams({ to: e.target.value || null, page: '1' })}
                  className="h-9 w-40"
                />
                {to && (
                  <button
                    onClick={() => updateParams({ to: null, page: '1' })}
                    className="text-mist-ink hover:text-espresso"
                    aria-label="Clear to date"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            </div>

            {/* Search */}
            <div className="space-y-1 flex-1 min-w-50">              <label className="text-xs font-medium text-mist-ink">Product / SKU</label>
              <div className="relative">
                <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-mist-ink" />
                <Input
                  placeholder="Search by product name or SKU..."
                  value={searchInput}
                  onChange={(e) => handleSearchChange(e.target.value)}
                  className="h-9 pl-9"
                />
              </div>
            </div>

            {/* Actor */}
            <div className="space-y-1 min-w-45">
              <label className="text-xs font-medium text-mist-ink">Staff</label>
              <Select
                value={actorId || '__all__'}
                onValueChange={(v) => updateParams({ actorId: v === '__all__' ? null : v, page: '1' })}
              >
                <SelectTrigger className="h-9">
                  <SelectValue placeholder="All Staff" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="__all__">All Staff</SelectItem>
                  {actors.map((a) => (
                    <SelectItem key={a.id} value={a.id}>{staffDisplayName(a.email)}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>

          {dateRangeError && (
            <p role="alert" className="font-body text-xs font-medium text-red-600">
              {dateRangeError}
            </p>
          )}

          {/* Row 2: reason chips */}
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-mist-ink">Reasons</label>
            <div className="flex flex-wrap gap-2">
              {ALL_REASONS.map((r) => {
                const active = selectedReasons.has(r);
                return (
                  <button
                    key={r}
                    onClick={() => toggleReason(r)}
                    className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium transition-colors ${
                      active
                        ? 'border-sand bg-white text-espresso'
                        : 'border-transparent bg-linen/50 text-mist-ink'
                    }`}
                  >
                    <span className={`h-2 w-2 rounded-full ${STOCK_MOVEMENT_REASON_DOT_COLOR[r]}`} />
                    {STOCK_MOVEMENT_REASON_LABELS[r]}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Clear all */}
          {hasNonDefaultFilters && (
            <button
              onClick={clearAllFilters}
              className="text-xs font-medium text-terracotta hover:underline"
            >
              Clear All Filters
            </button>
          )}
        </CardContent>
      </Card>

      {/* Active Filter Pills */}
      {hasNonDefaultFilters && (
        <div className="flex flex-wrap gap-2">
          {from && from !== getDefaultFrom() && (
            <Badge variant="secondary" className="gap-1">
              From: {from}
              <button onClick={() => updateParams({ from: null, page: '1' })} aria-label="Remove from filter">
                <X className="h-3 w-3" />
              </button>
            </Badge>
          )}
          {to && (
            <Badge variant="secondary" className="gap-1">
              To: {to}
              <button onClick={() => updateParams({ to: null, page: '1' })} aria-label="Remove to filter">
                <X className="h-3 w-3" />
              </button>
            </Badge>
          )}
          {search && (
            <Badge variant="secondary" className="gap-1">
              Search: {search}
              <button onClick={() => { setSearchInput(''); updateParams({ search: null, page: '1' }); }} aria-label="Remove search filter">
                <X className="h-3 w-3" />
              </button>
            </Badge>
          )}
          {actorId && (
            <Badge variant="secondary" className="gap-1">
              Staff: {selectedActor ? staffDisplayName(selectedActor.email) : actorId}
              <button onClick={() => updateParams({ actorId: null, page: '1' })} aria-label="Remove actor filter">
                <X className="h-3 w-3" />
              </button>
            </Badge>
          )}
          {reasonFilter !== null && (
            <Badge variant="secondary" className="gap-1">
              {/* ARGUS #183: the count is always against the full 13-reason
                  enum, so a partial URL can never hide a newer reason. */}
              Showing {selectedReasons.size} of {ALL_REASONS.length} reasons - click to toggle
              <button onClick={() => updateParams({ reasons: null, page: '1' })} aria-label="Reset reasons filter">
                <X className="h-3 w-3" />
              </button>
            </Badge>
          )}
        </div>
      )}

      {/* Table */}
      <div className="rounded-lg border border-sand/30 bg-pearl overflow-x-auto">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>
                <button onClick={toggleSort} className="inline-flex items-center gap-1 hover:text-espresso">
                  Date &amp; Time
                  {sortOrder === 'desc' ? <ArrowDown className="h-3.5 w-3.5" /> : <ArrowUp className="h-3.5 w-3.5" />}
                </button>
              </TableHead>
              <TableHead>Product</TableHead>
              <TableHead>Variant</TableHead>
              <TableHead>Reason</TableHead>
              <TableHead>Source</TableHead>
              <TableHead className="text-right">Change</TableHead>
              <TableHead className="text-right">Before</TableHead>
              <TableHead className="text-right">After</TableHead>
              <TableHead>Actor</TableHead>
              <TableHead>Note</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {dateRangeError ? (
              <TableRow>
                <TableCell colSpan={10} className="h-40">
                  <div className="flex flex-col items-center justify-center gap-2 text-center text-red-700">
                    <AlertTriangle className="h-8 w-8 text-red-500" />
                    <p className="text-sm font-medium">{dateRangeError}</p>
                    <p className="text-xs">
                      Adjust the dates to run the query - this is not an empty result.
                    </p>
                  </div>
                </TableCell>
              </TableRow>
            ) : isLoading
              ? Array.from({ length: 7 }).map((_, i) => (
                  <TableRow key={i}>
                    {Array.from({ length: 10 }).map((_, j) => (
                      <TableCell key={j}>
                        <Skeleton className="h-4 w-full" />
                      </TableCell>
                    ))}
                  </TableRow>
                ))
              : isError
                ? (
                    <TableRow>
                      <TableCell colSpan={10} className="h-40">
                        <div
                          role="alert"
                          className="flex flex-col items-center justify-center gap-2 text-center"
                        >
                          <AlertTriangle className="h-8 w-8 text-red-500" />
                          <p className="text-sm font-medium text-red-800">
                            Stock movements could not be loaded
                          </p>
                          <p className="max-w-md text-xs text-red-600">
                            {error instanceof Error && error.message
                              ? error.message
                              : 'The movement query failed.'}{' '}
                            This is a load failure, not an empty ledger.
                          </p>
                          <Button
                            variant="outline"
                            size="sm"
                            className="border-red-200 bg-white text-red-700 hover:bg-red-100"
                            onClick={() => void refetch()}
                            disabled={isFetching}
                          >
                            <RefreshCw
                              className={`mr-2 h-4 w-4 ${isFetching ? 'animate-spin' : ''}`}
                            />
                            {isFetching ? 'Retrying…' : 'Retry'}
                          </Button>
                        </div>
                      </TableCell>
                    </TableRow>
                  )
                : movements.length === 0
                ? (
                    <TableRow>
                      <TableCell colSpan={10} className="h-40">
                        <div className="flex flex-col items-center justify-center gap-2 text-mist-ink">
                          <PackageSearch className="h-10 w-10" />
                          <p className="text-sm">No stock movements found for the selected filters</p>
                        </div>
                      </TableCell>
                    </TableRow>
                  )
                : movements.map((m) => {
                    const isLow = m.quantityAfter <= m.variant.lowStockThreshold;
                    const source = resolveStockMovementSource(m);
                    const variantLabel = formatVariantLabel(m.variant);
                    return (
                      <TableRow key={m.id}>
                        <TableCell className="whitespace-nowrap text-sm">
                          {formatStockMovementDisplayTimestamp(m.createdAt)}
                        </TableCell>
                        <TableCell>
                          <Link
                            href={`/inventory/${m.variant.product.id}`}
                            className="text-sm font-medium text-espresso hover:underline"
                          >
                            {m.variant.product.name}
                          </Link>
                          <span className="block text-xs text-mist-ink">{m.variant.product.category.name}</span>
                        </TableCell>
                        <TableCell>
                          <span className="font-mono text-xs">{m.variant.sku}</span>
                          {variantLabel && (
                            <span className="ml-1.5 text-xs text-mist-ink">
                              {VARIANT_LABEL_SEPARATOR.trim()} {variantLabel}
                            </span>
                          )}
                        </TableCell>
                        <TableCell>
                          <Badge
                            variant={
                              isStockMovementReason(m.reason)
                                ? STOCK_MOVEMENT_REASON_BADGE_VARIANT[m.reason]
                                : 'secondary'
                            }
                          >
                            {stockMovementReasonLabel(m.reason)}
                          </Badge>
                        </TableCell>
                        <TableCell className="text-sm">
                          {source ? (
                            source.href ? (
                              <Link
                                href={source.href}
                                title={source.id}
                                className="text-espresso hover:underline"
                              >
                                {source.label}{' '}
                                <span className="font-mono text-xs text-mist-ink">
                                  {source.reference}
                                </span>
                              </Link>
                            ) : (
                              <span title={source.id}>
                                {source.label}{' '}
                                <span className="font-mono text-xs text-mist-ink">
                                  {source.reference}
                                </span>
                              </span>
                            )
                          ) : (
                            <span className="text-mist-ink/50">-</span>
                          )}
                        </TableCell>
                        <TableCell className="text-right font-mono text-sm">
                          <span className={m.quantityDelta > 0 ? 'text-green-600' : 'text-red-600'}>
                            {m.quantityDelta > 0 ? '+' : ''}
                            {formatQuantityWithUnit(
                              m.quantityDelta,
                              m.variant.unitShortLabel,
                            )}
                          </span>
                        </TableCell>
                        <TableCell className="text-right text-sm text-mist-ink">
                          {formatQuantityWithUnit(m.quantityBefore, m.variant.unitShortLabel)}
                        </TableCell>
                        <TableCell className={`text-right text-sm font-medium ${isLow ? 'text-red-600' : 'text-espresso'}`}>
                          {formatQuantityWithUnit(m.quantityAfter, m.variant.unitShortLabel)}
                        </TableCell>
                        <TableCell className="text-sm text-mist-ink">{stockActorLabel(m.actor)}</TableCell>
                        <TableCell className="max-w-50 text-sm text-mist-ink">
                          {m.note ? (
                            <span title={m.note}>{truncate(m.note, 60)}</span>
                          ) : (
                            <span className="text-mist-ink/50">-</span>
                          )}
                        </TableCell>
                      </TableRow>
                    );
                  })}
          </TableBody>
        </Table>
      </div>

      {/* Pagination */}
      {meta && !isError && !dateRangeError && meta.totalPages > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
          <p className="text-mist-ink">
            Showing {startItem}–{endItem} of {meta.total}
          </p>
          <div className="flex items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              disabled={currentPage <= 1}
              onClick={() => updateParams({ page: String(currentPage - 1) })}
            >
              <ChevronLeft className="mr-1 h-4 w-4" />
              Previous
            </Button>
            <span className="text-espresso font-medium">
              Page {currentPage} of {meta.totalPages}
            </span>
            <Button
              variant="outline"
              size="sm"
              disabled={currentPage >= meta.totalPages}
              onClick={() => updateParams({ page: String(currentPage + 1) })}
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
