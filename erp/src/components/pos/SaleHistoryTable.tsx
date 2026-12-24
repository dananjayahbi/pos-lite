'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Eye, Ban, ChevronLeft, ChevronRight, RotateCcw, Copy, Check, Pencil, AlertTriangle, Printer, Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { formatRupee, formatShortDate, formatShortTime } from '@/lib/format';
import { copyTextToClipboard } from '@/lib/clipboard';
import { defaultDateRange, type DateRangeFilterValue } from '@/lib/date-range';
import { usePermissions } from '@/hooks/usePermissions';
import { PERMISSIONS } from '@/lib/constants/permissions';
import { DateRangeFilter } from '@/components/pos/DateRangeFilter';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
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
import { Skeleton } from '@/components/ui/skeleton';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { SaleDetailModal } from '@/components/pos/SaleDetailModal';
import { printSaleInvoice } from '@/components/delivery/invoices/printOrderInvoice';
import { waitForPrintOverlayToClose } from '@/lib/print-session';
import { NewSaleSheet } from '@/components/sales/NewSaleSheet';
import { saleEmptyState, saleLineCount, saleUnitCount } from '@/components/sales/saleDisplay';
import { isReturnWindowExpired } from '@/lib/sales/return-window';
import { paymentMethodLabel } from '@/lib/sales/payment-method-label';
import { SALES_QUERY_KEY } from '@/components/sales/saleQueryKey';

interface SaleLine {
  id: string;
  productNameSnapshot: string;
  variantDescriptionSnapshot: string;
  sku: string;
  unitPrice: number;
  quantity: number;
  discountPercent: number;
  discountAmount: number;
  lineTotalBeforeDiscount: number;
  lineTotalAfterDiscount: number;
  returnedQuantity: number;
}

interface SaleCustomer {
  id: string;
  name: string;
  phone: string;
}

interface Sale {
  id: string;
  shiftId: string;
  cashierId: string;
  customerId: string | null;
  customer?: SaleCustomer | null;
  subtotal: number;
  discountAmount: number;
  taxAmount: number;
  deliveryCharge: number;
  totalAmount: number;
  paymentMethod:
    | 'CASH'
    | 'CARD'
    | 'BANK_TRANSFER'
    | 'LANKAQR'
    | 'SPLIT'
    | 'COD'
    | 'STORE_CREDIT'
    | 'EXCHANGE_CREDIT'
    | 'NONE'
    | null;
  paymentMethodNameSnapshot?: string | null;
  paymentMethodOption?: { id?: string; name?: string } | null;
  status: 'OPEN' | 'COMPLETED' | 'VOIDED';
  authorizingManagerId: string | null;
  saleDate: string | null;
  completedAt: string | null;
  createdAt: string;
  lines: SaleLine[];
}

/** Accounting date of the sale; pre-migration rows fall back to createdAt. */
export function saleAccountingDate(sale: Pick<Sale, 'saleDate' | 'createdAt'>): string {
  return sale.saleDate ?? sale.createdAt;
}

/** Stable, human-readable reference derived from the sale cuid. */
export function getShortId(id: string): string {
  return id.slice(0, 8).toUpperCase();
}

/** `dd MMM yyyy` in the operator's local timezone. */
function formatDate(dateStr: string): string {
  return formatShortDate(dateStr);
}

/** `HH:mm` in the operator's local timezone. */
function formatTime(dateStr: string): string {
  return formatShortTime(dateStr);
}

/** Guest sales have no customer record â€” never render a blank or "null". */
function customerLabel(sale: Sale): string {
  return sale.customer?.name?.trim() || 'Walk-in / Guest';
}

function PaymentBadge({
  method,
  label,
}: {
  method: string | null;
  label?: string | null | undefined;
}) {
  if (!method && !label)
    return (
      <Badge variant="secondary" className="text-[10px]">
        -
      </Badge>
    );
  const colors: Record<string, string> = {
    CASH: 'bg-[#2D6A4F] text-white',
    CARD: 'bg-[#1D4E89] text-white',
    BANK_TRANSFER: 'bg-[#0F766E] text-white',
    LANKAQR: 'bg-[#5B3E96] text-white',
    COD: 'bg-[#475569] text-white',
    SPLIT: 'bg-terracotta text-white',
    STORE_CREDIT: 'bg-[#7C5E10] text-white',
    EXCHANGE_CREDIT: 'bg-[#2D6A4F] text-white',
    NONE: 'bg-[#6B7280] text-white',
  };
  return (
    <Badge
      className={`text-[10px] ${(method && colors[method]) || 'bg-[#1D4E89] text-white'}`}
    >
      {label?.trim() || paymentMethodLabel(method)}
    </Badge>
  );
}

function StatusBadge({ status }: { status: string }) {
  const map: Record<string, { label: string; className: string }> = {
    COMPLETED: { label: 'Completed', className: 'bg-[#2D6A4F] text-white' },
    VOIDED: { label: 'Voided', className: 'bg-[#9B2226] text-white' },
    OPEN: { label: 'Held', className: 'bg-[#B7791F] text-white' },
  };
  const info = map[status];
  if (!info) return null;
  return <Badge className={`text-[10px] ${info.className}`}>{info.label}</Badge>;
}

export function SaleHistoryTable() {
  const router = useRouter();
  const { hasPermission } = usePermissions();
  const queryClient = useQueryClient();
  const canVoid = hasPermission(PERMISSIONS.SALE.voidSale);
  const canEdit = hasPermission(PERMISSIONS.SALE.editSale);

  // Filters
  const [status, setStatus] = useState('');
  const [paymentMethod, setPaymentMethod] = useState('');
  const [dateRange, setDateRange] = useState<DateRangeFilterValue>(
    defaultDateRange,
  );
  const [page, setPage] = useState(1);
  const limit = 20;

  // Detail modal
  const [selectedSaleId, setSelectedSaleId] = useState<string | null>(null);

  // Edit sheet (same full Record Sale form prefilled from the sale)
  const [editSaleId, setEditSaleId] = useState<string | null>(null);

  // Print invoice
  const [printingSaleId, setPrintingSaleId] = useState<string | null>(null);

  // Copy ID feedback
  const [copiedId, setCopiedId] = useState<string | null>(null);

  async function handlePrintInvoice(saleId: string) {
    setPrintingSaleId(saleId);
    try {
      await printSaleInvoice(saleId);
      await waitForPrintOverlayToClose();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not print invoice');
    } finally {
      setPrintingSaleId(null);
    }
  }

  function openReturnPage(saleId: string) {
    router.push(`/returns?saleId=${encodeURIComponent(saleId)}`);
  }

  async function copyToClipboard(id: string) {
    const ok = await copyTextToClipboard(id);
    if (!ok) {
      toast.error('Could not copy sale ID');
      return;
    }
    setCopiedId(id);
    setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 1500);
  }

  // Void dialog
  const [voidSaleTarget, setVoidSaleTarget] = useState<Sale | null>(null);
  const [voidLoading, setVoidLoading] = useState(false);
  const [voidError, setVoidError] = useState<string | null>(null);

  // Fetch sales
  const { data, isLoading, isError, refetch, isFetching } = useQuery({
    queryKey: [SALES_QUERY_KEY, status, paymentMethod, dateRange, page, limit],
    queryFn: async () => {
      const params = new URLSearchParams();
      if (status) params.set('status', status);
      if (paymentMethod) params.set('paymentMethod', paymentMethod);
      if (dateRange.from) {
        const from = new Date(`${dateRange.from}T00:00:00`);
        params.set('from', from.toISOString());
      }
      if (dateRange.to) {
        const to = new Date(`${dateRange.to}T23:59:59.999`);
        params.set('to', to.toISOString());
      }
      params.set('page', String(page));
      params.set('limit', String(limit));

      const res = await fetch(`/api/store/sales?${params.toString()}`);
      if (!res.ok) throw new Error('Failed to fetch sales');
      const json = (await res.json()) as {
        success: boolean;
        data: Sale[];
        meta: { page: number; limit: number; total: number; totalPages: number };
      };
      if (!json.success) throw new Error('Failed to fetch sales');
      return json;
    },
  });

  const sales: Sale[] = data?.data ?? [];
  const meta = data?.meta ?? { page: 1, total: 0, totalPages: 1 };

  const filteredSales = sales;
  const emptyState = saleEmptyState({
    preset: dateRange.preset,
    hasStatusFilter: status !== '',
    hasPaymentFilter: paymentMethod !== '',
  });

  const handleReset = () => {
    setStatus('');
    setPaymentMethod('');
    setDateRange(defaultDateRange());
    setPage(1);
  };

  const handleVoid = async () => {
    if (!voidSaleTarget) return;
    setVoidLoading(true);
    setVoidError(null);
    try {
      const res = await fetch(`/api/store/sales/${voidSaleTarget.id}/void`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      if (!res.ok) {
        const json = (await res.json().catch(() => null)) as {
          error?: { message?: string };
        } | null;
        const message = json?.error?.message ?? 'Failed to void sale';
        // ARGUS #1123: surface the failure inside the dialog and keep it open
        // so the cashier can read why the sale could not be reversed instead
        // of being left with a dialog that looks like it did nothing.
        setVoidError(message);
        toast.error(message);
        return;
      }
      toast.success(
        `Sale ${getShortId(voidSaleTarget.id)} has been voided and stock restored`,
      );
      void queryClient.invalidateQueries({ queryKey: [SALES_QUERY_KEY] });
      // The void moves money and stock the shift report/ledger read, so refresh
      // every cached view that shows the sale or the drawer.
      void queryClient.invalidateQueries({ queryKey: ['current-shift'] });
      void queryClient.invalidateQueries({ queryKey: ['shift-detail'] });
      void queryClient.invalidateQueries({ queryKey: ['shift-detail-report'] });
      setVoidSaleTarget(null);
    } catch {
      const message = 'Network error. Please try again.';
      setVoidError(message);
      toast.error(message);
    } finally {
      setVoidLoading(false);
    }
  };

  return (
    <div className="p-4 space-y-4">
      {/* Filter bar */}
      <div className="flex flex-wrap items-center gap-2">
        <select
          value={status}
          onChange={(e) => {
            setStatus(e.target.value);
            setPage(1);
          }}
          className="rounded-lg border border-mist bg-white px-3 py-1.5 font-body text-sm text-espresso"
        >
          <option value="">All Status</option>
          <option value="COMPLETED">Completed</option>
          <option value="VOIDED">Voided</option>
          <option value="OPEN">Held</option>
        </select>
        <select
          value={paymentMethod}
          onChange={(e) => {
            setPaymentMethod(e.target.value);
            setPage(1);
          }}
          className="rounded-lg border border-mist bg-white px-3 py-1.5 font-body text-sm text-espresso"
        >
          <option value="">All Payments</option>
          <option value="CASH">Cash</option>
          <option value="CARD">Card</option>
          <option value="BANK_TRANSFER">Bank Transfer</option>
          <option value="COD">COD</option>
          <option value="LANKAQR">LankaQR</option>
          <option value="SPLIT">Split</option>
          <option value="STORE_CREDIT">Store Credit</option>
          <option value="EXCHANGE_CREDIT">Exchange Credit</option>
          <option value="NONE">None</option>
        </select>
        <DateRangeFilter
          value={dateRange}
          onChange={(range) => {
            setDateRange(range);
            setPage(1);
          }}
        />
        <button
          type="button"
          onClick={handleReset}
          className="font-body text-xs text-terracotta hover:text-espresso transition-colors"
        >
          Reset
        </button>
      </div>

      {/* Table */}
      {isLoading ? (
        <div className="space-y-2">
          {Array.from({ length: 5 }).map((_, i) => (
            <Skeleton key={i} className="h-10 rounded bg-linen" />
          ))}
        </div>
      ) : isError ? (
        // ARGUS #1129: a failed fetch must not read as "no sales". Show an
        // explicit load-failure state with a retry, and keep the filters so
        // the operator can retry the same view.
        <div
          role="alert"
          className="flex flex-col items-center gap-3 rounded-xl border border-red-200 bg-red-50 px-4 py-10 text-center"
        >
          <AlertTriangle className="h-8 w-8 text-red-700" />
          <div>
            <p className="font-body text-sm font-semibold text-red-800">
              Sales could not be loaded
            </p>
            <p className="text-sand-ink mt-1 font-body text-xs">
              The sales list is unavailable - this is a load failure, not an empty ledger.
            </p>
          </div>
          <Button variant="outline" size="sm" onClick={() => void refetch()} disabled={isFetching}>
            <RotateCcw className="mr-2 h-3.5 w-3.5" />
            {isFetching ? 'Retrying…' : 'Retry'}
          </Button>
        </div>
      ) : filteredSales.length === 0 ? (
        <div className="py-8 text-center">
          <p className="text-mist-ink font-body text-sm">{emptyState.title}</p>
          <p className="text-sand-ink font-body mt-1 text-xs">{emptyState.hint}</p>
        </div>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="font-body text-xs">Reference</TableHead>
              <TableHead className="font-body text-xs">Date</TableHead>
              <TableHead className="font-body text-xs">Customer</TableHead>
              <TableHead className="font-body text-xs text-center">
                Items
              </TableHead>
              <TableHead className="font-body text-xs text-right">
                Total
              </TableHead>
              <TableHead className="font-body text-xs">Payment</TableHead>
              <TableHead className="font-body text-xs">Status</TableHead>
              <TableHead className="font-body text-xs text-right">
                Actions
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {filteredSales.map((sale) => (
              <TableRow key={sale.id} className="hover:bg-linen/50">
                <TableCell>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setSelectedSaleId(sale.id)}
                      className="font-mono text-xs text-espresso hover:text-terracotta transition-colors"
                      title={`Click to view sale details (${sale.id})`}
                    >
                      {getShortId(sale.id)}
                    </button>
                    <button
                      type="button"
                      onClick={() => copyToClipboard(sale.id)}
                      className="shrink-0 p-0.5 text-mist-ink hover:text-espresso transition-colors"
                      aria-label="Copy sale ID"
                      title="Copy full sale ID"
                    >
                      {copiedId === sale.id ? (
                        <Check className="h-3 w-3 text-[#2D6A4F]" />
                      ) : (
                        <Copy className="h-3 w-3" />
                      )}
                    </button>
                  </div>
                </TableCell>
                <TableCell className="font-body text-xs text-espresso whitespace-nowrap">
                  {/* ARGUS #82: show the accounting date the row is sorted by.
                      The clock time is explicitly the entry time because a
                      backdated sale carries a synthetic 12:00 anchor. */}
                  <div>
                    <p>{formatDate(saleAccountingDate(sale))}</p>
                    <p className="font-mono text-[10px] text-mist-ink">
                      Entered {formatTime(sale.createdAt)}
                    </p>
                  </div>
                </TableCell>
                <TableCell className="font-body text-xs text-espresso">
                  {sale.customer?.name ? (
                    <div className="min-w-0">
                      <p className="truncate font-medium">{customerLabel(sale)}</p>
                      <p className="font-mono text-[10px] text-mist-ink">{sale.customer.phone}</p>
                    </div>
                  ) : (
                    <span className="text-sand-ink italic">{customerLabel(sale)}</span>
                  )}
                </TableCell>
                <TableCell className="text-center">
                  <span
                    className="inline-flex items-center justify-center bg-mist/30 text-espresso font-body text-xs px-2 py-0.5 rounded-full"
                    title={`${saleLineCount(sale.lines)} line${saleLineCount(sale.lines) === 1 ? '' : 's'}`}
                  >
                    {saleUnitCount(sale.lines)}
                  </span>
                </TableCell>
                <TableCell className="text-right font-mono text-sm font-bold text-espresso">
                  {formatRupee(sale.totalAmount)}
                  {Number(sale.deliveryCharge ?? 0) > 0 && (
                    <span className="block font-body text-[10px] font-normal text-mist-ink">
                      incl. {formatRupee(sale.deliveryCharge)} delivery
                    </span>
                  )}
                </TableCell>
                <TableCell>
                  <PaymentBadge
                    method={sale.paymentMethod}
                    label={
                      sale.paymentMethodNameSnapshot?.trim() ||
                      sale.paymentMethodOption?.name?.trim() ||
                      null
                    }
                  />
                </TableCell>
                <TableCell>
                  <StatusBadge status={sale.status} />
                </TableCell>
                <TableCell className="text-right">
                  <div className="flex items-center justify-end gap-1">
                    <button
                      type="button"
                      onClick={() => void handlePrintInvoice(sale.id)}
                      disabled={printingSaleId !== null}
                      className="p-1 text-espresso hover:text-terracotta transition-colors disabled:cursor-not-allowed disabled:opacity-40"
                      aria-label="Print invoice"
                      title="Print invoice"
                      data-testid={`sale-print-invoice-${sale.id}`}
                    >
                      {printingSaleId === sale.id ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <Printer className="h-4 w-4" />
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => setSelectedSaleId(sale.id)}
                      className="p-1 text-mist-ink hover:text-espresso transition-colors"
                      aria-label="View sale"
                    >
                      <Eye className="h-4 w-4" />
                    </button>
                    {canEdit && sale.status === 'COMPLETED' && (
                      <button
                        type="button"
                        onClick={() => setEditSaleId(sale.id)}
                        className="p-1 text-espresso hover:text-terracotta transition-colors"
                        aria-label="Edit sale details"
                        title="Edit sale (same form as Add Sale)"
                      >
                        <Pencil className="h-4 w-4" />
                      </button>
                    )}
                    {canVoid && sale.status === 'COMPLETED' && (
                      <button
                        type="button"
                        onClick={() => {
                          setVoidError(null);
                          setVoidSaleTarget(sale);
                        }}
                        disabled={sale.lines.some((line) => (line.returnedQuantity ?? 0) > 0)}
                        title={
                          sale.lines.some((line) => (line.returnedQuantity ?? 0) > 0)
                            ? 'This sale has returns and cannot be voided'
                            : 'Void sale'
                        }
                        className="p-1 text-[#9B2226] hover:text-[#9B2226]/70 transition-colors disabled:cursor-not-allowed disabled:opacity-30"
                        aria-label="Void sale"
                      >
                        <Ban className="h-4 w-4" />
                      </button>
                    )}
                    {sale.status === 'COMPLETED' && (() => {
                      // ARGUS #87: the same 30-day rule as the return service,
                      // measured from the recorded selling date.
                      const returnWindowExpired = isReturnWindowExpired(sale);
                      const fullyReturned = sale.lines.every(l => (l.returnedQuantity ?? 0) >= l.quantity);

                      if (returnWindowExpired) {
                        return (
                          <Tooltip>
                            <TooltipTrigger asChild>
                              <button type="button" disabled className="p-1 text-mist-ink/50 cursor-not-allowed" aria-label="Return window expired">
                                <RotateCcw className="h-4 w-4" />
                              </button>
                            </TooltipTrigger>
                            <TooltipContent>
                              <p className="font-body text-xs">Sales older than 30 days cannot be returned</p>
                            </TooltipContent>
                          </Tooltip>
                        );
                      }
                      if (fullyReturned) {
                        return (
                          <button type="button" disabled className="p-1 text-mist-ink/50 cursor-not-allowed" aria-label="Fully returned">
                            <RotateCcw className="h-4 w-4" />
                          </button>
                        );
                      }
                      return (
                        <button
                          type="button"
                          onClick={() => openReturnPage(sale.id)}
                          className="p-1 text-terracotta hover:text-espresso transition-colors"
                          aria-label="Return items"
                          title="Return and refund"
                          data-testid={`sale-return-${sale.id}`}
                        >
                          <RotateCcw className="h-4 w-4" />
                        </button>
                      );
                    })()}
                  </div>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}

      {/* Pagination */}
      {meta.totalPages > 1 && (
        <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
          <p className="font-body text-xs text-mist-ink">
            Page {meta.page} of {meta.totalPages} ({meta.total} sales)
          </p>
          <div className="flex items-center gap-1">
            <Button
              variant="outline"
              size="sm"
              disabled={page <= 1}
              onClick={() => setPage((p) => p - 1)}
              aria-label="Previous page"
            >
              <ChevronLeft className="h-4 w-4" />
            </Button>
            <Button
              variant="outline"
              size="sm"
              disabled={page >= meta.totalPages}
              onClick={() => setPage((p) => p + 1)}
              aria-label="Next page"
            >
              <ChevronRight className="h-4 w-4" />
            </Button>
          </div>
        </div>
      )}

      {/* Void confirmation dialog */}
      <Dialog
        open={voidSaleTarget !== null}
        onOpenChange={(open) => {
          if (!open) {
            setVoidSaleTarget(null);
            setVoidError(null);
          }
        }}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="font-display">
              Void Sale {voidSaleTarget ? getShortId(voidSaleTarget.id) : ''}?
            </DialogTitle>
            <DialogDescription className="font-body text-sm">
              This will reverse the sale and restore stock for all line items.
              This action cannot be undone.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="gap-2">
            {voidError && (
              <p className="w-full text-left font-body text-sm text-[#9B2226]">
                {voidError}
              </p>
            )}
            <Button
              variant="outline"
              onClick={() => {
                setVoidSaleTarget(null);
                setVoidError(null);
              }}
              disabled={voidLoading}
            >
              Cancel
            </Button>
            <Button
              onClick={handleVoid}
              disabled={voidLoading}
              className="bg-[#9B2226] text-white hover:bg-[#9B2226]/90"
            >
              {voidLoading ? 'Voidingâ€¦' : 'Confirm Void'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Sale detail modal */}
      <SaleDetailModal
        sale={filteredSales.find((s) => s.id === selectedSaleId) ?? null}
        open={selectedSaleId !== null}
        onOpenChange={(open) => {
          if (!open) setSelectedSaleId(null);
        }}
      />

      {/* Edit sheet â€” customer, accounting date and delivery charge only */}
      <NewSaleSheet
        open={editSaleId !== null}
        editingSaleId={editSaleId}
        onOpenChange={(open) => {
          if (!open) setEditSaleId(null);
        }}
        onSuccess={() => {
          void queryClient.invalidateQueries({ queryKey: [SALES_QUERY_KEY] });
        }}
      />
    </div>
  );
}
