'use client';

import { useCallback, useState } from 'react';
import Link from 'next/link';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ChevronLeft,
  ChevronRight,
  Eye,
  MoreHorizontal,
  PackageCheck,
  Pencil,
  Plus,
  RotateCw,
  RotateCcw,
  Send,
  XCircle,
} from 'lucide-react';
import { toast } from 'sonner';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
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
import { formatRupee } from '@/lib/format';
import { canCancelPurchaseOrder } from '@/lib/services/purchaseOrderPermissions.core';

import { cancelPurchaseOrder } from './poApi';
import { formatPoDate, poDueDay, poDueState } from './poDates';
import { POStatusBadge } from './POStatusBadge';
import { poQueryKeys } from './poQueryKeys';
import type { PurchaseOrderListResponse, PurchaseOrderListItem } from './poTypes';

/** Every status the API can return, plus the "any" sentinel for the filter. */
const STATUS_OPTIONS = [
  'ALL',
  'DRAFT',
  'SENT',
  'PARTIALLY_RECEIVED',
  'RECEIVED',
  'CANCELLED',
] as const;

/**
 * ARGUS #1175: the filter used to print the raw enum (`PARTIALLY_RECEIVED`)
 * while the table badge read "Partially received". Use the badge vocabulary.
 */
const STATUS_LABELS: Record<string, string> = {
  DRAFT: 'Draft',
  SENT: 'Sent',
  PARTIALLY_RECEIVED: 'Partially received',
  RECEIVED: 'Received',
  CANCELLED: 'Cancelled',
};

interface SupplierOption {
  id: string;
  name: string;
  isActive?: boolean;
}

/** ARGUS #233: due date + overdue/paid state for the PO list. */
function PoDueCell({ po }: { po: PurchaseOrderListItem }) {
  const dueDay = poDueDay(po.orderDate, po.paymentTermDays);
  const state = poDueState({
    dueDay,
    status: po.status,
    outstanding: po.outstanding,
  });

  if (state === 'not_applicable' || !dueDay) {
    return <span className="text-xs text-mist-ink">-</span>;
  }

  return (
    <div>
      <span className={state === 'overdue' ? 'font-medium text-amber-700' : 'text-mist-ink'}>
        {formatPoDate(dueDay)}
      </span>
      {state === 'overdue' ? (
        <Badge className="ml-1 bg-amber-100 text-amber-800 hover:bg-amber-100" variant="secondary">
          Overdue
        </Badge>
      ) : state === 'paid' ? (
        <span className="block text-[10px] text-green-700">Paid</span>
      ) : null}
    </div>
  );
}

export function PurchaseOrdersListClient({ canApprove }: { canApprove: boolean }) {
  const queryClient = useQueryClient();

  const [supplierId, setSupplierId] = useState('ALL');
  const [status, setStatus] = useState('ALL');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [page, setPage] = useState(1);

  const [cancelTarget, setCancelTarget] = useState<PurchaseOrderListItem | null>(null);
  const [cancelling, setCancelling] = useState(false);

  // Filter setters reset pagination together with the filter, so page 4 of a
  // previous result set can never hide the new matches.
  const changeSupplier = useCallback((next: string) => {
    setSupplierId(next);
    setPage(1);
  }, []);

  const changeStatus = useCallback((next: string) => {
    setStatus(next);
    setPage(1);
  }, []);

  const changeFromDate = useCallback((next: string) => {
    setFromDate(next);
    setPage(1);
  }, []);

  const changeToDate = useCallback((next: string) => {
    setToDate(next);
    setPage(1);
  }, []);

  const hasActiveFilters =
    supplierId !== 'ALL' || status !== 'ALL' || fromDate !== '' || toDate !== '';

  const resetFilters = useCallback(() => {
    setSupplierId('ALL');
    setStatus('ALL');
    setFromDate('');
    setToDate('');
    setPage(1);
  }, []);

  const { data: suppliersData } = useQuery<{
    success: boolean;
    data: { suppliers: SupplierOption[] };
  }>({
    queryKey: poQueryKeys.supplierOptions(),
    // ARGUS #238: the PO list is a historical view, so its supplier filter must
    // include archived suppliers that still own POs. New-PO selection uses the
    // active-only supplier list elsewhere.
    queryFn: () =>
      fetch('/api/store/suppliers?limit=100&includeArchived=true').then((r) => r.json()),
    staleTime: 60_000,
  });
  const suppliers = suppliersData?.data?.suppliers ?? [];

  const { data, isLoading, isError, isFetching, refetch } = useQuery<{
    success: boolean;
    data: PurchaseOrderListResponse;
  }>({
    queryKey: poQueryKeys.list({ supplierId, status, from: fromDate, to: toDate, page }),
    queryFn: async () => {
      const params = new URLSearchParams();
      if (supplierId !== 'ALL') params.set('supplierId', supplierId);
      if (status !== 'ALL') params.set('status', status);
      if (fromDate) params.set('from', fromDate);
      if (toDate) params.set('to', toDate);
      params.set('page', String(page));
      params.set('limit', '20');
      const response = await fetch(`/api/store/purchase-orders?${params.toString()}`);
      const json = await response.json().catch(() => null);
      // ARGUS #1173: a `{ success:false }` envelope is a load failure, not an
      // empty ledger. Throwing puts React Query into its error state so the
      // table can offer a retry instead of "No purchase orders found".
      if (!response.ok || !json || json.success !== true) {
        throw new Error(json?.error?.message ?? 'Failed to load purchase orders');
      }
      return json as { success: true; data: PurchaseOrderListResponse };
    },
  });

  const pos = data?.data?.purchaseOrders ?? [];
  const totalPages = data?.data?.totalPages ?? 1;
  const invalidate = useCallback(
    async (poId?: string) => {
      await queryClient.invalidateQueries({ queryKey: poQueryKeys.all });
      if (poId) {
        await queryClient.invalidateQueries({ queryKey: poQueryKeys.detail(poId) });
      }
    },
    [queryClient],
  );

  const handleCancel = useCallback(async () => {
    if (!cancelTarget) return;
    setCancelling(true);
    try {
      await cancelPurchaseOrder(cancelTarget.id);
      toast.success(`${cancelTarget.referenceNo} cancelled`);
      setCancelTarget(null);
      await invalidate(cancelTarget.id);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Failed to cancel');
    } finally {
      setCancelling(false);
    }
  }, [cancelTarget, invalidate]);

  const handleMarkSent = useCallback(
    async (po: PurchaseOrderListItem) => {
      try {
        const res = await fetch(`/api/store/purchase-orders/${po.id}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ status: 'SENT' }),
        });
        const json = await res.json();
        if (!json.success) {
          toast.error(json.error?.message ?? 'Failed to update status');
          return;
        }
        toast.success(`${po.referenceNo} marked as Sent`);
        await invalidate(po.id);
      } catch {
        toast.error('Network error');
      }
    },
    [invalidate],
  );

  return (
    <div className="space-y-6 p-6 md:p-8">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="font-display text-2xl font-semibold text-espresso">Purchase Orders</h1>
          <p className="mt-1 text-sm text-sand-ink">
            Track what was ordered, what it costs, and what is still owed.
          </p>
        </div>
        <Button asChild>
          <Link href="/suppliers/purchase-orders/new">
            <Plus className="mr-2 h-4 w-4" />
            New Purchase Order
          </Link>
        </Button>
      </div>

      <div className="rounded-2xl border border-mist/60 bg-white p-3 shadow-sm">
        <div className="flex flex-wrap items-end gap-3">
          <div className="w-full min-w-0 sm:w-[200px]">
            <Label className="mb-1.5 block text-xs font-medium text-espresso/60">
              Supplier
            </Label>
            <Select value={supplierId} onValueChange={changeSupplier}>
              <SelectTrigger
                aria-label="Filter by supplier"
                className="h-10 w-full border-mist bg-white"
              >
                <SelectValue placeholder="All Suppliers" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="ALL">All Suppliers</SelectItem>
                {suppliers.map((supplier) => (
                  <SelectItem key={supplier.id} value={supplier.id}>
                    {supplier.name}
                    {supplier.isActive === false ? ' (archived)' : ''}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="w-full min-w-0 sm:w-[180px]">
            <Label className="mb-1.5 block text-xs font-medium text-espresso/60">Status</Label>
            <Select value={status} onValueChange={changeStatus}>
              <SelectTrigger
                aria-label="Filter by status"
                className="h-10 w-full border-mist bg-white"
              >
                <SelectValue placeholder="All Statuses" />
              </SelectTrigger>
              <SelectContent>
                {STATUS_OPTIONS.map((option) => (
                  <SelectItem key={option} value={option}>
                    {option === 'ALL'
                      ? 'All Statuses'
                      : (STATUS_LABELS[option] ?? option.replace(/_/g, ' '))}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="w-full min-w-0 sm:w-[170px]">
            <Label
              htmlFor="po-order-date-from"
              className="mb-1.5 block text-xs font-medium text-espresso/60"
            >
              Order date from
            </Label>
            <Input
              id="po-order-date-from"
              type="date"
              value={fromDate}
              onChange={(event) => changeFromDate(event.target.value)}
              className="h-10 w-full border-mist bg-white"
            />
          </div>
          <div className="w-full min-w-0 sm:w-[170px]">
            <Label
              htmlFor="po-order-date-to"
              className="mb-1.5 block text-xs font-medium text-espresso/60"
            >
              Order date to
            </Label>
            <Input
              id="po-order-date-to"
              type="date"
              value={toDate}
              onChange={(event) => changeToDate(event.target.value)}
              className="h-10 w-full border-mist bg-white"
            />
          </div>

          {hasActiveFilters && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={resetFilters}
              className="h-10 px-3 text-xs text-terracotta hover:bg-terracotta/10 hover:text-terracotta"
            >
              <RotateCcw className="mr-1.5 h-3.5 w-3.5" />
              Reset
            </Button>
          )}
        </div>
      </div>

      {isError ? (
        <div className="rounded-lg border border-red-200 bg-red-50 p-6">
          <p className="text-sm font-medium text-red-700">Failed to load purchase orders.</p>
          <p className="mt-1 text-sm text-red-700">
            The ledger could not be loaded. Check your connection and try again.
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
      <div className="overflow-x-auto rounded-lg border border-sand/30 bg-pearl">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>PO Reference</TableHead>
              <TableHead>Supplier</TableHead>
              <TableHead>Status</TableHead>
              <TableHead>Payment</TableHead>
              <TableHead className="text-center">Lines</TableHead>
              <TableHead className="text-right">Total</TableHead>
              <TableHead>Order Date</TableHead>
              <TableHead>Expected Delivery</TableHead>
              <TableHead>Due</TableHead>
              <TableHead className="text-right">Actions</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {isLoading ? (
              Array.from({ length: 5 }).map((_, rowIndex) => (
                <TableRow key={rowIndex}>
                  {Array.from({ length: 10 }).map((__, cellIndex) => (
                    <TableCell key={cellIndex}>
                      <Skeleton className="h-4 w-full" />
                    </TableCell>
                  ))}
                </TableRow>
              ))
            ) : pos.length === 0 ? (
              <TableRow>
                <TableCell colSpan={10} className="py-8 text-center text-mist-ink">
                  No purchase orders found
                </TableCell>
              </TableRow>
            ) : (
              pos.map((po) => (
                <TableRow key={po.id}>
                  <TableCell>
                    <Link
                      href={`/suppliers/purchase-orders/${po.id}`}
                      className="font-mono text-sm text-terracotta hover:underline"
                    >
                      {po.referenceNo}
                    </Link>
                  </TableCell>
                  <TableCell>{po.supplier.name}</TableCell>
                  <TableCell>
                    <POStatusBadge status={po.status} />
                  </TableCell>
                  <TableCell>
                    {po.status === 'CANCELLED' ? (
                      <span className="text-xs text-mist-ink">-</span>
                    ) : po.paymentState === 'PAID' ? (
                      <Badge className="bg-green-50 text-green-700" variant="secondary">
                        Paid
                      </Badge>
                    ) : po.paymentState === 'PARTIALLY_PAID' ? (
                      <div>
                        <Badge className="bg-amber-50 text-amber-700" variant="secondary">
                          Partially paid
                        </Badge>
                        <span className="mt-1 block text-[10px] text-mist-ink">
                          {formatRupee(po.paidTotal ?? 0)} paid,{' '}
                          {formatRupee(po.outstanding ?? 0)} due
                        </span>
                      </div>
                    ) : (
                      <span className="text-xs text-mist-ink">Unpaid</span>
                    )}
                  </TableCell>
                  <TableCell className="text-center">{po._count.lines}</TableCell>
                  <TableCell className="text-right font-mono">
                    {po.status === 'CANCELLED' ? (
                      <span className="text-mist-ink">
                        <span className="block text-[10px] font-normal">Ordered</span>
                        {formatRupee(po.totalAmount)}
                      </span>
                    ) : (
                      <>
                    {formatRupee(po.payableAmount ?? po.totalAmount)}
                    {Number(po.payableAmount ?? po.totalAmount) !== Number(po.totalAmount) ? (
                      <span className="ml-1 block text-[10px] font-normal text-mist-ink">
                        Ordered {formatRupee(po.totalAmount)}
                      </span>
                    ) : Number(po.discountAmount) > 0 ? (
                      <span className="ml-1 block text-[10px] font-normal text-mist-ink line-through">
                        {formatRupee(po.subtotalAmount)}
                      </span>
                    ) : null}
                      </>
                    )}
                  </TableCell>
                  <TableCell className="text-mist-ink">{formatPoDate(po.orderDate)}</TableCell>
                  <TableCell className="text-mist-ink">
                    {po.expectedDeliveryDate ? formatPoDate(po.expectedDeliveryDate) : '-'}
                  </TableCell>
                  <TableCell>
                    <PoDueCell po={po} />
                  </TableCell>
                  <TableCell className="text-right">
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button variant="ghost" size="sm" aria-label="Row actions">
                          <MoreHorizontal className="h-4 w-4" />
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end" className="border-sand/30 bg-pearl">
                        <DropdownMenuItem asChild>
                          <Link
                            href={`/suppliers/purchase-orders/${po.id}`}
                            className="flex cursor-pointer items-center gap-2"
                          >
                            <Eye className="h-4 w-4" />
                            View Details
                          </Link>
                        </DropdownMenuItem>
                        {po.status !== 'CANCELLED' ? (
                          <DropdownMenuItem asChild>
                            <Link
                              href={`/suppliers/purchase-orders/${po.id}?edit=1`}
                              className="flex cursor-pointer items-center gap-2"
                            >
                              <Pencil className="h-4 w-4" />
                              Edit
                            </Link>
                          </DropdownMenuItem>
                        ) : null}
                        {po.status === 'DRAFT' && canApprove ? (
                          <DropdownMenuItem
                            className="flex cursor-pointer items-center gap-2"
                            onClick={() => void handleMarkSent(po)}
                          >
                            <Send className="h-4 w-4" />
                            Mark as Sent
                          </DropdownMenuItem>
                        ) : null}
                        {po.status === 'SENT' || po.status === 'PARTIALLY_RECEIVED' ? (
                          <DropdownMenuItem asChild>
                            <Link
                              href={`/suppliers/purchase-orders/${po.id}/receive`}
                              className="flex cursor-pointer items-center gap-2"
                            >
                              <PackageCheck className="h-4 w-4" />
                              Receive Goods
                            </Link>
                          </DropdownMenuItem>
                        ) : null}
                        {canCancelPurchaseOrder(po.status) ? (
                          <>
                            <DropdownMenuSeparator />
                            <DropdownMenuItem
                              className="flex cursor-pointer items-center gap-2 text-red-600 focus:text-red-600"
                              onClick={() => setCancelTarget(po)}
                            >
                              <XCircle className="h-4 w-4" />
                              Cancel PO
                            </DropdownMenuItem>
                          </>
                        ) : po.status === 'PARTIALLY_RECEIVED' ? (
                          <>
                            <DropdownMenuSeparator />
                            <DropdownMenuItem
                              disabled
                              className="flex cursor-not-allowed items-center gap-2 text-mist-ink"
                            >
                              <XCircle className="h-4 w-4" />
                              Cancel unavailable - goods received
                            </DropdownMenuItem>
                          </>
                        ) : null}
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      </div>
      )}

      {!isError && totalPages > 1 ? (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-sm text-mist-ink">
            Page {page} of {totalPages}
          </p>
          <div className="flex gap-2">
            <Button
              variant="outline"
              size="sm"
              disabled={page <= 1}
              onClick={() => setPage((current) => current - 1)}
            >
              <ChevronLeft className="mr-1 h-4 w-4" />
              Previous
            </Button>
            <Button
              variant="outline"
              size="sm"
              disabled={page >= totalPages}
              onClick={() => setPage((current) => current + 1)}
            >
              Next
              <ChevronRight className="ml-1 h-4 w-4" />
            </Button>
          </div>
        </div>
      ) : null}

      <Dialog
        open={cancelTarget !== null}
        onOpenChange={(open) => {
          if (!open) setCancelTarget(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Cancel Purchase Order?</DialogTitle>
            <DialogDescription>
              Are you sure you want to cancel {cancelTarget?.referenceNo ?? ''}? This action cannot
              be undone.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => setCancelTarget(null)}
              disabled={cancelling}
            >
              Keep
            </Button>
            <Button variant="destructive" onClick={handleCancel} disabled={cancelling}>
              {cancelling ? 'Cancelling…' : 'Cancel PO'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
