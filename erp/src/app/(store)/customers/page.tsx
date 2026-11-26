'use client';

import { useState, useEffect, useCallback } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { Skeleton } from '@/components/ui/skeleton';
import { Plus, Eye, Pencil, ChevronLeft, ChevronRight, Upload, AlertCircle } from 'lucide-react';
import { formatRelativeDate, formatRupee } from '@/lib/format';
import { formatCustomerPhone } from '@/lib/services/customerDisplay.core';
import { CustomerSheet } from '@/components/customers/CustomerSheet';
import { LoyaltyBadge } from '@/components/customers/LoyaltyBadge';
import { RepeatBuyersTabs, type RepeatBuyersFilter } from '@/components/customers/RepeatBuyersTabs';
import { ErrorBoundary } from '@/components/ErrorBoundary';
import { CUSTOMER_SPEND_BANDS } from '@/lib/services/customerSpendBands.core';
import {
  CustomerLoadError,
  resolveCustomerListState,
} from '@/lib/services/customerLoad.core';
import { resolveCustomerEditAccess } from '@/lib/services/customerPermissions.core';
import { usePermissions } from '@/hooks/usePermissions';
import { PERMISSIONS } from '@/lib/constants/permissions';

// ── Types ────────────────────────────────────────────────────────────────────

interface Customer {
  id: string;
  name: string;
  phone: string;
  phone2?: string | null;
  email?: string | null;
  address?: string | null;
  city?: string | null;
  gender?: string | null;
  birthday?: string | null;
  notes?: string | null;
  tags: string[];
  creditBalance: string | number;
  totalSpend: string | number;
  isActive: boolean;
  orderCount: number;
  lastPurchaseAt?: string | null;
}

interface CustomersResponse {
  customers: Customer[];
  total: number;
  page: number;
  totalPages: number;
}

// ── Spend band options ───────────────────────────────────────────────────────
// Bands come from the shared, disjoint definition so a customer on a boundary
// is counted in exactly one band (ARGUS #312).

const SPEND_BANDS = CUSTOMER_SPEND_BANDS;

// ── Relative timestamps ──────────────────────────────────────────────────────
// ARGUS #319: one relative-date helper. The list used to print `22d ago` while
// the detail page printed `3 weeks ago` for the same date; both now use the
// shared `formatRelativeDate` from `@/lib/format`.

// ── Page ─────────────────────────────────────────────────────────────────────

export default function CustomersPage() {
  const queryClient = useQueryClient();
  const { hasPermission, isLoading: permissionsLoading } = usePermissions();
  const { canEdit: canEditCustomer } = resolveCustomerEditAccess({
    permissionsLoading,
    hasEditPermission: hasPermission(PERMISSIONS.CUSTOMER.editCustomer),
  });

  // Filters
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [tag, setTag] = useState('ALL');
  const [spendBand, setSpendBand] = useState('0');
  const [audience, setAudience] = useState<RepeatBuyersFilter>('ALL');
  const [page, setPage] = useState(1);

  // Sheet
  const [sheetOpen, setSheetOpen] = useState(false);
  const [editingCustomer, setEditingCustomer] = useState<Customer | undefined>(undefined);

  // Debounce search
  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(search);
      setPage(1);
    }, 400);
    return () => clearTimeout(timer);
  }, [search]);

  // Reset the page whenever a filter changes. Done in the handlers (not an
  // effect) so the query is not run twice for the old and new page.
  const changeTag = (value: string) => {
    setTag(value);
    setPage(1);
  };
  const changeSpendBand = (value: string) => {
    setSpendBand(value);
    setPage(1);
  };
  const changeAudience = (value: RepeatBuyersFilter) => {
    setAudience(value);
    setPage(1);
  };

  // Build query params
  const band = SPEND_BANDS[Number(spendBand)] ?? SPEND_BANDS[0]!;
  const queryParams = new URLSearchParams();
  if (debouncedSearch) queryParams.set('search', debouncedSearch);
  if (tag !== 'ALL') queryParams.set('tag', tag);
  if (band.min !== undefined) queryParams.set('spendMin', String(band.min));
  if (band.max !== undefined) queryParams.set('spendMax', String(band.max));
  if (audience === 'REPEAT') queryParams.set('repeatBuyers', 'true');
  queryParams.set('page', String(page));
  queryParams.set('limit', '20');

  const { data, isLoading, isError, error, isFetching, refetch } = useQuery<{
    success: boolean;
    data: CustomersResponse;
  }>({
    queryKey: ['customers', debouncedSearch, tag, spendBand, audience, page],
    queryFn: async () => {
      const res = await fetch(`/api/store/customers?${queryParams.toString()}`);
      let json: {
        success?: boolean;
        data?: CustomersResponse;
        error?: { message?: string };
      } | null = null;
      try {
        json = await res.json();
      } catch {
        // A non-JSON error response still needs an explicit load error.
      }
      if (!res.ok || !json?.success || !json.data) {
        throw new CustomerLoadError(
          json?.error?.message ??
            (res.status === 403
              ? 'You do not have permission to view customers'
              : 'Failed to load customers'),
          res.status,
        );
      }
      return { success: true, data: json.data };
    },
  });

  const result = data?.data;
  const listState = resolveCustomerListState({
    isLoading,
    isError,
    customerCount: result?.customers.length ?? 0,
  });
  const loadErrorMessage =
    error instanceof Error ? error.message : 'Failed to load customers';

  const handleSuccess = useCallback(() => {
    queryClient.invalidateQueries({ queryKey: ['customers'] });
  }, [queryClient]);

  const openCreate = useCallback(() => {
    setEditingCustomer(undefined);
    setSheetOpen(true);
  }, []);

  const openEdit = useCallback((customer: Customer) => {
    if (!canEditCustomer) return;
    setEditingCustomer(customer);
    setSheetOpen(true);
  }, [canEditCustomer]);

  const getCreditColor = (val: string | number) => {
    const n = Number(val);
    if (n > 0) return 'text-green-700';
    if (n < 0) return 'text-terracotta';
    return 'text-espresso';
  };

  return (
    <div className="space-y-6 p-6 md:p-8">
      {/* Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <h1 className="text-2xl font-display font-bold text-espresso">Customers</h1>
          <p className="text-sm text-sand-ink mt-1">
            Manage your customer directory
          </p>
        </div>
        <div className="flex flex-wrap gap-2 sm:justify-end">
          <Button variant="outline" asChild>
            <Link href="/customers/import">
              <Upload className="mr-2 h-4 w-4" />
              Import Customers
            </Link>
          </Button>
          <Button onClick={openCreate}>
            <Plus className="mr-2 h-4 w-4" />
            Add Customer
          </Button>
        </div>
      </div>

      {/* Filters */}
      <div className="flex flex-wrap items-center gap-3">
        <RepeatBuyersTabs
          value={audience}
          onChange={changeAudience}
          repeatCount={listState === 'ready' ? result?.total : undefined}
        />
        <Input
          placeholder="Search by name or phone..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className="w-64"
        />
        <Select value={tag} onValueChange={changeTag}>
          <SelectTrigger className="w-40">
            <SelectValue placeholder="Tag" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="ALL">All Tags</SelectItem>
            <SelectItem value="VIP">VIP</SelectItem>
            <SelectItem value="REGULAR">Regular</SelectItem>
            <SelectItem value="WHOLESALE">Wholesale</SelectItem>
            <SelectItem value="STAFF">Staff</SelectItem>
            <SelectItem value="ONLINE">Online</SelectItem>
          </SelectContent>
        </Select>
        <Select value={spendBand} onValueChange={changeSpendBand}>
          <SelectTrigger className="w-48">
            <SelectValue placeholder="Spend" />
          </SelectTrigger>
          <SelectContent>
            {SPEND_BANDS.map((b, i) => (
              <SelectItem key={b.key} value={String(i)}>
                {b.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      {/* Table */}
      <ErrorBoundary>
      <div className="rounded-lg border border-sand/30 bg-white">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Name</TableHead>
              <TableHead>Phone</TableHead>
              <TableHead>Tags</TableHead>
              <TableHead>Last Purchase</TableHead>
              <TableHead className="text-right">Credit Balance</TableHead>
              <TableHead className="text-right">Total Spend</TableHead>
              <TableHead className="text-right">Actions</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {listState === 'loading' ? (
              Array.from({ length: 5 }).map((_, i) => (
                <TableRow key={i}>
                  {Array.from({ length: 7 }).map((_, j) => (
                    <TableCell key={j}>
                      <Skeleton className="h-4 w-24" />
                    </TableCell>
                  ))}
                </TableRow>
              ))
            ) : listState === 'error' ? (
              <TableRow>
                <TableCell colSpan={7} className="py-12">
                  <div role="alert" className="mx-auto max-w-lg text-center">
                    <AlertCircle className="mx-auto h-6 w-6 text-terracotta" />
                    <p className="mt-2 font-medium text-espresso">
                      Could not load customers
                    </p>
                    <p className="mt-1 text-sm text-sand-ink">{loadErrorMessage}</p>
                    <Button
                      variant="outline"
                      size="sm"
                      className="mt-4"
                      disabled={isFetching}
                      onClick={() => void refetch()}
                    >
                      {isFetching ? 'Retrying...' : 'Retry'}
                    </Button>
                  </div>
                </TableCell>
              </TableRow>
            ) : listState === 'empty' ? (
              <TableRow>
                <TableCell colSpan={7} className="text-center py-12 text-sand-ink">
                  No customers found
                </TableCell>
              </TableRow>
            ) : (
              result?.customers.map((c) => (
                <TableRow key={c.id}>
                  <TableCell>
                    <div className="flex items-center gap-2">
                      <Link
                        href={`/customers/${c.id}`}
                        className="font-medium text-espresso hover:text-terracotta transition-colors"
                      >
                        {c.name}
                      </Link>
                      <LoyaltyBadge orderCount={c.orderCount} size="sm" />
                    </div>
                  </TableCell>
                  <TableCell className="font-mono text-sm">{formatCustomerPhone(c.phone)}</TableCell>
                  <TableCell>
                    <div className="flex flex-wrap gap-1">
                      {c.tags.map((t) => (
                        <Badge key={t} variant="secondary" className="text-xs">
                          {t}
                        </Badge>
                      ))}
                    </div>
                  </TableCell>
                  <TableCell className="text-sm text-sand-ink">
                    {formatRelativeDate(c.lastPurchaseAt) ?? '-'}
                  </TableCell>
                  <TableCell className={`text-right font-mono ${getCreditColor(c.creditBalance)}`}>
                    {formatRupee(c.creditBalance)}
                  </TableCell>
                  <TableCell className="text-right font-mono">
                    {formatRupee(c.totalSpend)}
                  </TableCell>
                  <TableCell className="text-right">
                    <div className="flex justify-end gap-1">
                      <Button variant="ghost" size="sm" asChild>
                        <Link
                          href={`/customers/${c.id}`}
                          aria-label={`View ${c.name}`}
                          title={`View ${c.name}`}
                        >
                          <Eye className="h-4 w-4" aria-hidden="true" />
                        </Link>
                      </Button>
                      {canEditCustomer && (
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => openEdit(c)}
                          aria-label={`Edit ${c.name}`}
                          title={`Edit ${c.name}`}
                        >
                          <Pencil className="h-4 w-4" aria-hidden="true" />
                        </Button>
                      )}
                    </div>
                  </TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      </div>
      </ErrorBoundary>

      {/* Pagination */}
      {listState === 'ready' && result && result.totalPages > 1 && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-sm text-sand-ink">
            Page {result.page} of {result.totalPages} · {result.total} customer{result.total !== 1 ? 's' : ''}
          </p>
          <div className="flex gap-2">
            <Button
              variant="outline"
              size="sm"
              disabled={page <= 1}
              onClick={() => setPage((p) => p - 1)}
            >
              <ChevronLeft className="h-4 w-4 mr-1" />
              Prev
            </Button>
            <Button
              variant="outline"
              size="sm"
              disabled={page >= result.totalPages}
              onClick={() => setPage((p) => p + 1)}
            >
              Next
              <ChevronRight className="h-4 w-4 ml-1" />
            </Button>
          </div>
        </div>
      )}

      {/* Sheet */}
      <CustomerSheet
        customer={editingCustomer}
        open={sheetOpen && (canEditCustomer || !editingCustomer)}
        onOpenChange={setSheetOpen}
        onSuccess={handleSuccess}
      />
    </div>
  );
}
