'use client';

import { useState, useEffect, useCallback } from 'react';
import { useQuery } from '@tanstack/react-query';
import { formatRupee, formatShortDateTime } from '@/lib/format';
import { returnStaffLabel } from '@/components/returns/returnAuthorizer';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Skeleton } from '@/components/ui/skeleton';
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
import { ReturnDetailModal } from '@/components/pos/ReturnDetailModal';
import { SaleDetailModal } from '@/components/pos/SaleDetailModal';
import { Check, Minus, AlertTriangle, Eye, ChevronLeft, ChevronRight, X } from 'lucide-react';
import { formatQuantityWithUnit } from '@/lib/units/quantity.core';

interface ReturnLine {
  id: string;
  productNameSnapshot: string;
  variantDescriptionSnapshot: string;
  quantity: number;
  unitShortLabel?: string;
  unitPrice: number | string;
  lineRefundAmount: number | string;
  isRestocked: boolean;
}

interface SaleData {
  id: string;
  subtotal: number;
  discountAmount: number;
  taxAmount: number;
  totalAmount: number;
  paymentMethod: 'CASH' | 'CARD' | 'BANK_TRANSFER' | 'LANKAQR' | 'SPLIT' | 'COD' | 'STORE_CREDIT' | 'EXCHANGE_CREDIT' | 'NONE' | null;
  status: 'OPEN' | 'COMPLETED' | 'VOIDED';
  authorizingManagerId: string | null;
  createdAt: string;
  lines: Array<{
    id: string;
    productNameSnapshot: string;
    variantDescriptionSnapshot: string;
    sku: string;
    unitPrice: number;
    quantity: number;
    unitShortLabel?: string;
    discountPercent: number;
    discountAmount: number;
    lineTotalBeforeDiscount: number;
    lineTotalAfterDiscount: number;
  }>;
}

interface ReturnRecord {
  id: string;
  refundAmount: number | string;
  refundMethod: 'CASH' | 'CARD_REVERSAL' | 'STORE_CREDIT' | 'EXCHANGE';
  refundMethodNameSnapshot?: string | null;
  refundAccountId?: string | null;
  refundAccount?: { id: string; name: string; type?: string | null } | null;
  restockItems: boolean;
  reason: string;
  status: string;
  createdAt: string;
  lines: ReturnLine[];
  originalSale: SaleData;
  initiatedBy: { id: string; email: string };
  // Nullable: legacy rows and non-manager refunds have no recorded authorizer.
  authorizedBy: { id: string; email: string } | null;
}

interface Filters {
  originalSaleId: string;
  refundMethod: string;
  from: string;
  to: string;
  page: number;
}

const refundMethodLabel: Record<string, string> = {
  CASH: 'Cash',
  CARD_REVERSAL: 'Card Reversal',
  STORE_CREDIT: 'Store Credit',
  EXCHANGE: 'Exchange',
};

const refundMethodBadgeClass: Record<string, string> = {
  CASH: 'bg-green-100 text-green-800 border-green-200',
  CARD_REVERSAL: 'bg-blue-100 text-blue-800 border-blue-200',
  STORE_CREDIT: 'bg-mist/30 text-espresso border-mist',
  EXCHANGE: 'bg-terracotta text-white border-terracotta',
};

function formatDateTime(dateStr: string): string {
  return formatShortDateTime(dateStr);
}

export function ReturnsHistoryTable() {
  const [filters, setFilters] = useState<Filters>({
    originalSaleId: '',
    refundMethod: '',
    from: '',
    to: '',
    page: 1,
  });
  const [debouncedSaleId, setDebouncedSaleId] = useState('');
  const [selectedReturn, setSelectedReturn] = useState<ReturnRecord | null>(null);
  const [returnModalOpen, setReturnModalOpen] = useState(false);
  const [selectedSale, setSelectedSale] = useState<SaleData | null>(null);
  const [saleModalOpen, setSaleModalOpen] = useState(false);

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSaleId(filters.originalSaleId);
      setFilters((prev) => ({ ...prev, page: 1 }));
    }, 300);
    return () => clearTimeout(timer);
  }, [filters.originalSaleId]);

  const buildParams = useCallback(() => {
    const params = new URLSearchParams();
    if (debouncedSaleId) params.set('originalSaleId', debouncedSaleId);
    if (filters.refundMethod) params.set('refundMethod', filters.refundMethod);
    if (filters.from) params.set('from', new Date(filters.from).toISOString());
    if (filters.to) {
      const toDate = new Date(filters.to);
      toDate.setHours(23, 59, 59, 999);
      params.set('to', toDate.toISOString());
    }
    params.set('page', String(filters.page));
    params.set('limit', '25');
    return params.toString();
  }, [debouncedSaleId, filters.refundMethod, filters.from, filters.to, filters.page]);

  const { data, isLoading, error } = useQuery<{
    success: boolean;
    data: ReturnRecord[];
    pagination: { total: number; page: number; limit: number; totalPages: number };
  }>({
    queryKey: ['returns', debouncedSaleId, filters.refundMethod, filters.from, filters.to, filters.page],
    queryFn: async () => {
      const res = await fetch(`/api/store/returns?${buildParams()}`);
      const json = (await res.json().catch(() => null)) as {
        success: boolean;
        data: ReturnRecord[];
        pagination: { total: number; page: number; limit: number; totalPages: number };
        error?: { message?: string };
      } | null;
      // ARGUS #98: surface the server's clear "reference matches more than one
      // sale" message instead of a generic failure.
      if (!res.ok || !json?.success) {
        throw new Error(json?.error?.message ?? 'Failed to fetch returns');
      }
      return json;
    },
    staleTime: 30_000,
  });

  const returns = data?.data ?? [];
  const pagination = data?.pagination;
  const hasFilters = filters.originalSaleId || filters.refundMethod || filters.from || filters.to;
  // ARGUS #105: a short/ambiguous reference is a lookup problem, so it belongs
  // beside the input rather than only replacing the whole table.
  const lookupError =
    debouncedSaleId.trim() !== '' && error instanceof Error ? error.message : null;

  const clearFilters = () => {
    setFilters({ originalSaleId: '', refundMethod: '', from: '', to: '', page: 1 });
    setDebouncedSaleId('');
  };

  return (
    <div className="space-y-4 p-4">
      <div className="space-y-3">
        <div className="flex flex-wrap items-end gap-3">
          <div className="w-full space-y-1 sm:w-[150px]">
            <label htmlFor="returns-from" className="font-body text-mist-ink block text-xs">
              From
            </label>
            <input
              id="returns-from"
              type="date"
              value={filters.from}
              onChange={(e) => setFilters((prev) => ({ ...prev, from: e.target.value, page: 1 }))}
              className="border-mist/50 font-body text-espresso focus:ring-terracotta h-9 w-full rounded-md border bg-white px-3 text-sm focus:ring-1 focus:outline-none"
            />
          </div>
          <div className="w-full space-y-1 sm:w-[150px]">
            <label htmlFor="returns-to" className="font-body text-mist-ink block text-xs">
              To
            </label>
            <input
              id="returns-to"
              type="date"
              value={filters.to}
              onChange={(e) => setFilters((prev) => ({ ...prev, to: e.target.value, page: 1 }))}
              className="border-mist/50 font-body text-espresso focus:ring-terracotta h-9 w-full rounded-md border bg-white px-3 text-sm focus:ring-1 focus:outline-none"
            />
          </div>
          <div className="w-full space-y-1 sm:w-[180px]">
            <label
              htmlFor="returns-refund-method"
              className="font-body text-mist-ink block text-xs"
            >
              Refund Method
            </label>
            <Select
              value={filters.refundMethod}
              onValueChange={(value) =>
                setFilters((prev) => ({
                  ...prev,
                  refundMethod: value === 'ALL' ? '' : value,
                  page: 1,
                }))
              }
            >
              <SelectTrigger
                id="returns-refund-method"
                className="font-body h-9 w-full text-sm"
              >
                <SelectValue placeholder="All Methods" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="ALL">All Methods</SelectItem>
                <SelectItem value="CASH">Cash</SelectItem>
                <SelectItem value="CARD_REVERSAL">Bank / Gateway Refund</SelectItem>
                <SelectItem value="STORE_CREDIT">Store Credit</SelectItem>
                <SelectItem value="EXCHANGE">Exchange</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="w-full space-y-1 sm:w-60">
            <label htmlFor="returns-sale-ref" className="font-body text-mist-ink block text-xs">
              Sale Ref
            </label>
            <Input
              id="returns-sale-ref"
              placeholder="Search by sale reference..."
              value={filters.originalSaleId}
              onChange={(e) => setFilters((prev) => ({ ...prev, originalSaleId: e.target.value }))}
              className="font-body h-9 w-full text-sm"
              aria-invalid={lookupError !== null}
              aria-describedby={lookupError ? 'returns-sale-ref-error' : undefined}
            />
          </div>
          {hasFilters && (
            <Button
              variant="outline"
              size="sm"
              onClick={clearFilters}
              className="h-9 w-full sm:w-auto"
            >
              <X className="mr-1 h-3.5 w-3.5" />
              Clear Filters
            </Button>
          )}
        </div>
        {lookupError && (
          <p
            id="returns-sale-ref-error"
            role="alert"
            className="font-body max-w-72 text-[11px] leading-snug text-[#9B2226]"
          >
            {lookupError}
          </p>
        )}
      </div>

      {isLoading ? (
        <div className="space-y-2">
          {Array.from({ length: 6 }).map((_, i) => (
            <Skeleton key={i} className="h-12 rounded bg-linen" />
          ))}
        </div>
      ) : error ? (
        lookupError ? (
          <p className="py-10 text-center font-body text-xs text-sand-ink">
            Fix the reference above to see matching returns, or clear the filter.
          </p>
        ) : (
          <div className="flex flex-col items-center justify-center space-y-2 py-16">
            <p className="max-w-md text-center font-body text-sm text-[#9B2226]">
              {error instanceof Error ? error.message : 'Failed to load returns'}
            </p>
            {hasFilters && (
              <Button variant="outline" size="sm" onClick={clearFilters}>
                Clear Filters
              </Button>
            )}
          </div>
        )
      ) : returns.length === 0 ? (
        <div className="flex flex-col items-center justify-center space-y-2 py-16">
          <p className="font-body text-sm text-mist-ink">No returns found</p>
          {hasFilters && (
            <Button variant="outline" size="sm" onClick={clearFilters}>
              Clear Filters
            </Button>
          )}
        </div>
      ) : (
        <div className="overflow-hidden rounded-lg border border-mist/30">
          <Table>
            <TableHeader>
              <TableRow className="bg-linen">
                <TableHead className="font-body text-xs text-mist-ink">Return Ref</TableHead>
                <TableHead className="font-body text-xs text-mist-ink">Original Sale</TableHead>
                <TableHead className="font-body text-xs text-mist-ink">Date</TableHead>
                <TableHead className="text-center font-body text-xs text-mist-ink">Items</TableHead>
                <TableHead className="text-right font-body text-xs text-mist-ink">Refund</TableHead>
                <TableHead className="font-body text-xs text-mist-ink">Method</TableHead>
                <TableHead className="text-center font-body text-xs text-mist-ink">Restocked</TableHead>
                <TableHead className="font-body text-xs text-mist-ink">Authorized By</TableHead>
                <TableHead className="text-center font-body text-xs text-mist-ink">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {returns.map((returnRecord) => {
                const totalQty = returnRecord.lines.reduce((sum, line) => sum + line.quantity, 0);
                const itemSummary =
                  returnRecord.lines.length > 0 &&
                  returnRecord.lines.every(
                    (line) => (line.unitShortLabel ?? '') === (returnRecord.lines[0]?.unitShortLabel ?? ''),
                  )
                    ? formatQuantityWithUnit(totalQty, returnRecord.lines[0]?.unitShortLabel)
                    : returnRecord.lines
                        .map((line) => formatQuantityWithUnit(line.quantity, line.unitShortLabel))
                        .join(', ');
                const allRestocked = returnRecord.lines.every((line) => line.isRestocked);
                const someRestocked = returnRecord.lines.some((line) => line.isRestocked);

                return (
                  <TableRow key={returnRecord.id}>
                    <TableCell className="font-mono text-xs text-espresso">
                      {returnRecord.id.slice(0, 8).toUpperCase()}
                    </TableCell>
                    <TableCell>
                      <button
                        type="button"
                        className="font-mono text-xs text-terracotta hover:underline"
                        onClick={() => {
                          setSelectedSale(returnRecord.originalSale);
                          setSaleModalOpen(true);
                        }}
                      >
                        {returnRecord.originalSale.id.slice(0, 8).toUpperCase()}
                      </button>
                    </TableCell>
                    <TableCell className="whitespace-nowrap font-body text-xs text-espresso">
                      {formatDateTime(returnRecord.createdAt)}
                    </TableCell>
                    <TableCell className="text-center font-body text-xs text-espresso">
                      {itemSummary || '0'}
                    </TableCell>
                    <TableCell className="text-right font-mono text-xs text-espresso">
                      {formatRupee(returnRecord.refundAmount)}
                    </TableCell>
                    <TableCell>
                      <Badge
                        variant="outline"
                        className={`text-[10px] ${refundMethodBadgeClass[returnRecord.refundMethod] ?? ''}`}
                      >
                        {returnRecord.refundMethodNameSnapshot?.trim()
                          ? `${returnRecord.refundMethodNameSnapshot.trim()} Reversal`
                          : returnRecord.refundAccount?.name?.trim()
                            ? returnRecord.refundAccount.name.trim()
                            : (refundMethodLabel[returnRecord.refundMethod] ??
                              returnRecord.refundMethod)}
                      </Badge>
                    </TableCell>
                    <TableCell className="text-center">
                      {allRestocked ? (
                        <Check className="mx-auto h-4 w-4 text-green-600" />
                      ) : someRestocked ? (
                        <AlertTriangle className="mx-auto h-4 w-4 text-yellow-500" />
                      ) : (
                        <Minus className="mx-auto h-4 w-4 text-mist-ink" />
                      )}
                    </TableCell>
                    <TableCell className="font-body text-xs text-espresso">
                      {returnStaffLabel(returnRecord.authorizedBy)}
                    </TableCell>
                    <TableCell className="text-center">
                      <Button
                        variant="outline"
                        size="sm"
                        className="h-7 px-2"
                        onClick={() => {
                          setSelectedReturn(returnRecord);
                          setReturnModalOpen(true);
                        }}
                      >
                        <Eye className="h-3.5 w-3.5" />
                      </Button>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </div>
      )}

      {pagination && pagination.totalPages > 1 && (
        <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
          <p className="font-body text-xs text-mist-ink">
            Page {pagination.page} of {pagination.totalPages} ({pagination.total} total)
          </p>
          <div className="flex items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              disabled={pagination.page <= 1}
              onClick={() => setFilters((prev) => ({ ...prev, page: prev.page - 1 }))}
            >
              <ChevronLeft className="mr-1 h-4 w-4" />
              Previous
            </Button>
            <Button
              variant="outline"
              size="sm"
              disabled={pagination.page >= pagination.totalPages}
              onClick={() => setFilters((prev) => ({ ...prev, page: prev.page + 1 }))}
            >
              Next
              <ChevronRight className="ml-1 h-4 w-4" />
            </Button>
          </div>
        </div>
      )}

      <ReturnDetailModal
        returnData={selectedReturn}
        open={returnModalOpen}
        onOpenChange={setReturnModalOpen}
      />

      <SaleDetailModal
        sale={selectedSale}
        open={saleModalOpen}
        onOpenChange={setSaleModalOpen}
      />
    </div>
  );
}