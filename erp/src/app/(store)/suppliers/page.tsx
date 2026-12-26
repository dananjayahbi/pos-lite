'use client';

import { useState, useEffect, useCallback } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Skeleton } from '@/components/ui/skeleton';
import { Switch } from '@/components/ui/switch';
import { Plus, Pencil, Archive, ChevronLeft, ChevronRight, ArrowRight, RotateCw, ShieldX } from 'lucide-react';
import { toast } from 'sonner';
import { SupplierSheet } from '@/components/suppliers/SupplierSheet';
import { RestoreSupplierButton } from '@/components/suppliers/RestoreSupplierButton';
import { getSuppliersListState } from '@/lib/services/supplierListState.core';
import { formatRupee } from '@/lib/format';
import { usePermissions } from '@/hooks/usePermissions';
import { PERMISSIONS } from '@/lib/constants/permissions';

// ── Types ────────────────────────────────────────────────────────────────────

interface Supplier {
  id: string;
  name: string;
  contactName?: string | null;
  phone: string;
  whatsappNumber?: string | null;
  email?: string | null;
  address?: string | null;
  leadTimeDays: number;
  notes?: string | null;
  isActive: boolean;
  _count: { purchaseOrders: number };
  /** ARGUS #239: status split + committed/outstanding value. */
  purchaseOrderSummary?: {
    total: number;
    draft: number;
    open: number;
    received: number;
    cancelled: number;
    committedValue: number;
    outstandingValue: number;
  };
}

interface SuppliersResponse {
  suppliers: Supplier[];
  total: number;
  page: number;
  totalPages: number;
}

// ── Page ─────────────────────────────────────────────────────────────────────

export default function SuppliersPage() {
  const queryClient = useQueryClient();
  // ARGUS #240: every supplier API returns 403 for a cashier, but the page
  // still rendered an empty master list and an active Add Supplier button.
  const { hasPermission, isLoading: permissionsLoading } = usePermissions();
  const canView = hasPermission(PERMISSIONS.SUPPLIER.viewSupplier);
  const canCreate = hasPermission(PERMISSIONS.SUPPLIER.createSupplier);
  const canEdit = hasPermission(PERMISSIONS.SUPPLIER.editSupplier);

  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [page, setPage] = useState(1);
  // M06-05 (OBS-10) — mirrors the products Deleted-filter pattern: archived
  // suppliers stay hidden until the operator explicitly asks for them.
  const [includeArchived, setIncludeArchived] = useState(false);

  const [sheetOpen, setSheetOpen] = useState(false);
  const [editingSupplier, setEditingSupplier] = useState<Supplier | undefined>(undefined);

  const [archiveTarget, setArchiveTarget] = useState<Supplier | undefined>(undefined);
  const [archiving, setArchiving] = useState(false);

  // Debounce search
  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(search);
      setPage(1);
    }, 400);
    return () => clearTimeout(timer);
  }, [search]);

  // Build query params
  const queryParams = new URLSearchParams();
  if (debouncedSearch) queryParams.set('search', debouncedSearch);
  queryParams.set('page', String(page));
  queryParams.set('limit', '20');
  if (includeArchived) queryParams.set('includeArchived', 'true');

  const { data, isLoading, isError, isFetching, refetch } = useQuery<{
    success: boolean;
    data: SuppliersResponse;
  }>({
    queryKey: ['suppliers', debouncedSearch, page, includeArchived],
    // Do not fire a request the role is guaranteed to receive 403 for.
    enabled: canView,
    queryFn: async () => {
      const response = await fetch(`/api/store/suppliers?${queryParams.toString()}`);
      const json = await response.json().catch(() => null);
      // ARGUS #234: a `{ success:false }` envelope is a load failure, not an
      // empty list. Throwing also puts React Query into its error state.
      if (!response.ok || !json || json.success !== true) {
        throw new Error(json?.error?.message ?? 'Failed to load suppliers');
      }
      return json as { success: true; data: SuppliersResponse };
    },
  });

  const suppliers = data?.data?.suppliers ?? [];
  const totalPages = data?.data?.totalPages ?? 1;
  const listState = getSuppliersListState({
    isLoading,
    isError,
    success: data?.success,
    count: suppliers.length,
  });

  const handleSuccess = useCallback(() => {
    queryClient.invalidateQueries({ queryKey: ['suppliers'] });
  }, [queryClient]);

  const openCreate = useCallback(() => {
    setEditingSupplier(undefined);
    setSheetOpen(true);
  }, []);

  const openEdit = useCallback((supplier: Supplier) => {
    setEditingSupplier(supplier);
    setSheetOpen(true);
  }, []);

  const handleArchive = useCallback(async () => {
    if (!archiveTarget) return;
    setArchiving(true);
    try {
      const res = await fetch(`/api/store/suppliers/${archiveTarget.id}/archive`, {
        method: 'PATCH',
      });
      const json = await res.json();
      if (!json.success) {
        toast.error(json.error?.message ?? 'Failed to archive supplier');
        return;
      }
      toast.success(`${archiveTarget.name} archived`);
      setArchiveTarget(undefined);
      handleSuccess();
    } catch {
      toast.error('Network error');
    } finally {
      setArchiving(false);
    }
  }, [archiveTarget, handleSuccess]);

  return (
    <div className="space-y-6 p-6 md:p-8">
      {permissionsLoading ? (
        <div className="space-y-3">
          {Array.from({ length: 5 }).map((_, index) => (
            <Skeleton key={index} className="h-12 w-full" />
          ))}
        </div>
      ) : !canView ? (
        <div className="flex flex-col items-center justify-center gap-4 rounded-lg border border-sand/40 bg-white py-20 text-center">
          <ShieldX className="h-12 w-12 text-mist-ink" />
          <h1 className="font-display text-2xl font-semibold text-espresso">Access Denied</h1>
          <p className="max-w-md text-sm text-muted-foreground">
            You do not have permission to view suppliers. Ask an owner or manager to grant
            the supplier view permission.
          </p>
          <Button variant="outline" asChild>
            <Link href="/">Back to Dashboard</Link>
          </Button>
        </div>
      ) : (
        <>
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="font-display text-2xl font-semibold text-espresso">Suppliers</h1>
          <p className="text-sm text-muted-foreground">
            Manage your suppliers and{' '}
            <Link
              href="/suppliers/purchase-orders"
              className="text-terracotta hover:underline inline-flex items-center gap-1"
            >
              Purchase Orders <ArrowRight className="h-3 w-3" />
            </Link>
          </p>
        </div>
        {canCreate && (
          <Button onClick={openCreate}>
            <Plus className="mr-2 h-4 w-4" />
            Add Supplier
          </Button>
        )}
      </div>

      {/* Search */}
      <div className="flex items-center gap-4">
        <Input
          placeholder="Search suppliers…"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className="max-w-sm"
        />
        <label className="flex items-center gap-2 text-sm text-muted-foreground">
          <Switch
            size="sm"
            checked={includeArchived}
            onCheckedChange={(checked) => {
              setIncludeArchived(checked);
              setPage(1);
            }}
            aria-label="Include archived"
          />
          Include archived
        </label>
      </div>

      {/* Table */}
      {listState === 'error' ? (
        <div className="rounded-lg border border-red-200 bg-red-50 p-6">
          <p className="text-sm font-medium text-red-700">Failed to load suppliers.</p>
          <p className="mt-1 text-sm text-red-700">
            The list could not be loaded. Check your connection and try again.
          </p>
          <Button
            variant="outline"
            size="sm"
            className="mt-4"
            onClick={() => void refetch()}
            disabled={isFetching}
          >
            <RotateCw className={`mr-2 h-4 w-4 ${isFetching ? 'animate-spin' : ''}`} />
            {isFetching ? 'Retrying...' : 'Retry'}
          </Button>
        </div>
      ) : (
      <div className="rounded-lg border border-sand/30 bg-white">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Name</TableHead>
              <TableHead>Contact</TableHead>
              <TableHead>Phone</TableHead>
              <TableHead>WhatsApp</TableHead>
              <TableHead>Lead Time</TableHead>
              <TableHead className="text-center">Purchase Activity</TableHead>
              <TableHead className="text-right">Committed / Due</TableHead>
              <TableHead className="text-right">Actions</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {listState === 'loading' ? (
              Array.from({ length: 5 }).map((_, i) => (
                <TableRow key={i}>
                  {Array.from({ length: 8 }).map((_, j) => (
                    <TableCell key={j}>
                      <Skeleton className="h-4 w-full" />
                    </TableCell>
                  ))}
                </TableRow>
              ))
            ) : listState === 'empty' ? (
              <TableRow>
                <TableCell colSpan={8} className="py-8 text-center text-muted-foreground">
                  No suppliers found
                </TableCell>
              </TableRow>
            ) : (
              suppliers.map((s) => (
                <TableRow key={s.id}>
                  <TableCell>
                    <div className="flex max-w-[260px] items-center gap-2">
                      {canEdit ? (
                        <button
                          type="button"
                          onClick={() => openEdit(s)}
                          title={s.name}
                          className="min-w-0 truncate text-left font-medium text-espresso hover:text-terracotta hover:underline"
                        >
                          {s.name}
                        </button>
                      ) : (
                        // ARGUS #1178: read-only roles get plain text, not a
                        // focusable button that does nothing.
                        <span
                          className="min-w-0 truncate font-medium text-espresso"
                          title={s.name}
                        >
                          {s.name}
                        </span>
                      )}
                      {!s.isActive && (
                        <Badge variant="secondary" className="shrink-0 text-muted-foreground">
                          Archived
                        </Badge>
                      )}
                    </div>
                  </TableCell>
                  <TableCell className="text-muted-foreground">
                    <div className="max-w-[180px] truncate" title={s.contactName ?? undefined}>
                      {s.contactName ?? '-'}
                    </div>
                  </TableCell>
                  <TableCell className="font-mono text-sm">{s.phone}</TableCell>
                  <TableCell className="text-sm">
                    {s.whatsappNumber === s.phone ? (
                      <span className="text-muted-foreground">Same as phone</span>
                    ) : (
                      <span className="font-mono">{s.whatsappNumber ?? '-'}</span>
                    )}
                  </TableCell>
                  <TableCell>
                    <Badge variant="secondary" className="text-muted-foreground">
                      {s.leadTimeDays} days
                    </Badge>
                  </TableCell>
                  <TableCell className="text-center">
                    <div className="font-medium text-espresso">
                      {s.purchaseOrderSummary?.total ?? s._count.purchaseOrders}
                    </div>
                    {s.purchaseOrderSummary ? (
                      <div className="text-[10px] leading-4 text-muted-foreground">
                        {s.purchaseOrderSummary.draft} draft ·{' '}
                        {s.purchaseOrderSummary.open} open ·{' '}
                        {s.purchaseOrderSummary.received} received
                        {s.purchaseOrderSummary.cancelled > 0
                          ? ` · ${s.purchaseOrderSummary.cancelled} cancelled`
                          : ''}
                      </div>
                    ) : null}
                  </TableCell>
                  <TableCell className="text-right">
                    {s.purchaseOrderSummary ? (
                      <>
                        <div className="font-mono text-sm">
                          {formatRupee(s.purchaseOrderSummary.committedValue)}
                        </div>
                        {s.purchaseOrderSummary.outstandingValue > 0 ? (
                          <div className="text-[10px] text-amber-700">
                            {formatRupee(s.purchaseOrderSummary.outstandingValue)} due
                          </div>
                        ) : (
                          <div className="text-[10px] text-muted-foreground">fully paid</div>
                        )}
                      </>
                    ) : (
                      <span className="text-muted-foreground">-</span>
                    )}
                  </TableCell>
                  <TableCell className="text-right">
                    {canEdit ? (
                      <div className="flex items-center justify-end gap-1">
                        {s.isActive ? (
                          <>
                            <Button variant="ghost" size="sm" onClick={() => openEdit(s)}>
                              <Pencil className="h-4 w-4" />
                            </Button>
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() => setArchiveTarget(s)}
                            >
                              <Archive className="h-4 w-4" />
                            </Button>
                          </>
                        ) : (
                          // M06-05: archived rows are read-only (PATCH → 409),
                          // so the row offers Restore instead of Edit/Archive.
                          <RestoreSupplierButton supplierId={s.id} supplierName={s.name} />
                        )}
                      </div>
                    ) : (
                      <span className="text-xs text-muted-foreground">Read only</span>
                    )}
                  </TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      </div>
      )}

      {/* Pagination */}
      {listState !== 'error' && totalPages > 1 && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-sm text-muted-foreground">
            Page {page} of {totalPages}
          </p>
          <div className="flex gap-2">
            <Button
              variant="outline"
              size="sm"
              disabled={page <= 1}
              onClick={() => setPage((p) => p - 1)}
            >
              <ChevronLeft className="mr-1 h-4 w-4" />
              Previous
            </Button>
            <Button
              variant="outline"
              size="sm"
              disabled={page >= totalPages}
              onClick={() => setPage((p) => p + 1)}
            >
              Next
              <ChevronRight className="ml-1 h-4 w-4" />
            </Button>
          </div>
        </div>
      )}

      {/* Supplier Sheet */}
      <SupplierSheet
        supplier={editingSupplier}
        open={sheetOpen}
        onOpenChange={setSheetOpen}
        onSuccess={handleSuccess}
      />

      {/* Archive Confirm Dialog */}
      <Dialog open={!!archiveTarget} onOpenChange={(o) => { if (!o) setArchiveTarget(undefined); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Archive {archiveTarget?.name}?</DialogTitle>
            <DialogDescription>
              They will no longer appear in new purchase order selections. Existing POs are not affected.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setArchiveTarget(undefined)} disabled={archiving}>
              Cancel
            </Button>
            <Button variant="destructive" onClick={handleArchive} disabled={archiving}>
              {archiving ? 'Archiving…' : 'Archive'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
        </>
      )}
    </div>
  );
}
