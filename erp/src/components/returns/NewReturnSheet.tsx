'use client';

import { useState, useEffect, useMemo } from 'react';
import { useSession } from 'next-auth/react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { AlertTriangle, ArrowLeftRight, Loader2, Search } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Sheet, SheetContent, SheetFooter, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { canAuthorizeReturn } from '@/components/returns/returnAuthorizer';
import {
  REFUND_METHODS,
  customRefundOptionsForSale,
  defaultRefundMethodForSale,
  refundMethodTenderMismatchReason,
  type SaleTenderSnapshot,
} from '@/lib/services/returnTender.core';
import type { PaymentLegMethod, PaymentMethod, ReturnRefundMethod } from '@/generated/prisma/client';
import { formatRupee } from '@/lib/format';
import { buildReturnRefundPreview } from '@/components/returns/refundPreview';
import { useCartStore } from '@/stores/cartStore';

// ── Types ─────────────────────────────────────────────────────────────────────

interface SaleLine {
  id: string;
  variantId: string;
  productNameSnapshot: string;
  variantDescriptionSnapshot: string;
  sku: string;
  quantity: number;
  unitPrice: string;
  /** Post-discount line total; the refund preview/serving basis (ARGUS #99). */
  lineTotalAfterDiscount: string | number;
  /** Tax charged on this line at sale time; 0/absent on legacy rows. */
  lineTax?: string | number | null;
  returnedQuantity: number;
  /** Refunded so far on completed returns (ARGUS #104). */
  returnedRefundAmount?: number | string | null;
  returnedTaxAmount?: number | string | null;
}

interface SaleDetail {
  id: string;
  totalAmount: string;
  taxAmount?: string | number | null;
  discountAmount?: string | number | null;
  customer?: { id: string } | null;
  /** Tender header + legs, used to constrain the refund method (ARGUS #96). */
  paymentMethod?: PaymentMethod | null;
  payments?: Array<{
    method: PaymentLegMethod;
    amount?: string | number;
    paymentMethodOptionId?: string | null;
    paymentMethodNameSnapshot?: string | null;
    accountId?: string | null;
    paymentMethodOption?: {
      id: string;
      name: string;
      isSystem: boolean;
      behavior?: string;
    } | null;
    account?: { id: string; name: string } | null;
  }>;
  lines: SaleLine[];
}

interface ReturnLine {
  saleLineId: string;
  variantId: string;
  maxQty: number;
  quantity: number;
  enabled: boolean;
  productName: string;
  variantDesc: string;
  sku: string;
}

type RefundMethod = 'CASH' | 'CARD_REVERSAL' | 'STORE_CREDIT' | 'EXCHANGE';

interface NewReturnSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSuccess?: () => void;
}

// ── Component ─────────────────────────────────────────────────────────────────

export function NewReturnSheet({ open, onOpenChange, onSuccess }: NewReturnSheetProps) {
  const qc = useQueryClient();
  const { data: session } = useSession();
  const currentUserId = session?.user?.id ?? '';

  const [saleIdInput, setSaleIdInput] = useState('');
  const [queriedSaleId, setQueriedSaleId] = useState('');
  const [returnLines, setReturnLines] = useState<ReturnLine[]>([]);
  const [refundMethod, setRefundMethod] = useState<RefundMethod>('CASH');
  const [refundPaymentMethodId, setRefundPaymentMethodId] = useState<string | undefined>(
    undefined,
  );
  const [refundAccountId, setRefundAccountId] = useState<string | undefined>(undefined);
  const [restockItems, setRestockItems] = useState(true);
  const [reason, setReason] = useState('');
  const [reasonError, setReasonError] = useState<string | null>(null);
  const [cardReversalRef, setCardReversalRef] = useState('');
  const [cardRefError, setCardRefError] = useState<string | null>(null);

  const {
    data: sale,
    isFetching: saleFetching,
    error: saleError,
  } = useQuery({
    queryKey: ['saleForReturn', queriedSaleId],
    queryFn: async () => {
      const res = await fetch(
        `/api/store/returns/sale-lookup?reference=${encodeURIComponent(queriedSaleId)}`,
      );
      const json = (await res.json()) as { success: boolean; data?: SaleDetail; error?: { message: string } };
      if (!json.success) throw new Error(json.error?.message ?? 'Sale not found');
      return json.data!;
    },
    enabled: queriedSaleId.length > 0,
    retry: false,
  });

  function lookupSale() {
    const trimmed = saleIdInput.trim();
    if (trimmed) setQueriedSaleId(trimmed);
  }

  // Initialise return lines when sale data loads
  useEffect(() => {
    if (!sale) return;
    setReturnLines(
      sale.lines
        .filter((l) => l.quantity - l.returnedQuantity > 0)
        .map((l) => ({
          saleLineId: l.id,
          variantId: l.variantId,
          maxQty: l.quantity - l.returnedQuantity,
          quantity: 1,
          enabled: false,
          productName: l.productNameSnapshot,
          variantDesc: l.variantDescriptionSnapshot,
          sku: l.sku,
        })),
    );
  }, [sale]);

  const selectedLines = returnLines.filter((l) => l.enabled && l.quantity > 0);
  const storeCreditAvailable = Boolean(sale?.customer?.id);
  const customRefundOptions = useMemo(
    () => customRefundOptionsForSale(sale as SaleTenderSnapshot | undefined),
    [sale],
  );

  // ARGUS #99: same pure calculation as the return service, so the preview's
  // line refunds/tax match what will be persisted for the selected quantities.
  const refundPreview = useMemo(() => {
    if (!sale) return null;
    return buildReturnRefundPreview(
      {
        lines: sale.lines,
        taxAmount: sale.taxAmount ?? 0,
        discountAmount: sale.discountAmount ?? 0,
      },
      selectedLines.map((line) => ({
        saleLineId: line.saleLineId,
        quantity: line.quantity,
      })),
    );
  }, [sale, selectedLines]);

  const previewByLine = useMemo(
    () => new Map((refundPreview?.lines ?? []).map((line) => [line.saleLineId, line])),
    [refundPreview],
  );

  // ARGUS #96: only refund through a tender the sale collected.
  const tenderMismatchReasons = useMemo(() => {
    const reasons: Partial<Record<ReturnRefundMethod, string>> = {};
    if (!sale) return reasons;
    for (const method of REFUND_METHODS) {
      const reason = refundMethodTenderMismatchReason(
        method,
        sale as SaleTenderSnapshot,
      );
      if (reason) reasons[method] = reason;
    }
    return reasons;
  }, [sale]);

  // Derived, never synced via an effect: a method ruled out by the original
  // tender or the customer link falls back without cascading renders.
  const fallbackRefundMethod = defaultRefundMethodForSale(sale as SaleTenderSnapshot, {
    storeCreditAvailable,
  });
  const effectiveRefundMethod: RefundMethod =
    (refundMethod !== 'STORE_CREDIT' || storeCreditAvailable) &&
    !tenderMismatchReasons[refundMethod]
      ? refundMethod
      : fallbackRefundMethod;
  const effectiveCustomRefundOption =
    effectiveRefundMethod === 'CARD_REVERSAL'
      ? (customRefundOptions.find((option) => option.methodId === refundPaymentMethodId) ??
        customRefundOptions[0])
      : undefined;

  const refundDestination =
    effectiveRefundMethod === 'CASH'
      ? 'Cash from the drawer'
      : effectiveRefundMethod === 'CARD_REVERSAL'
        ? `${effectiveCustomRefundOption?.methodName ?? 'Card'} reversal${cardReversalRef.trim() ? ` · ${cardReversalRef.trim()}` : ''}${
            effectiveCustomRefundOption?.accountName
              ? ` → ${effectiveCustomRefundOption.accountName}`
              : ''
          }`
        : effectiveRefundMethod === 'EXCHANGE'
          ? 'Exchange credit toward a replacement sale'
          : 'Store credit to the linked customer';

  const { mutate: submitReturn, isPending } = useMutation({
    mutationFn: async () => {
      if (selectedLines.length === 0) throw new Error('Select at least one item to return');
      // ARGUS #1133: the server requires a 5-character reason; validate here so
      // the click produces a visible field error instead of a silent no-op.
      if (reason.trim().length < 5) {
        throw new Error('Enter a reason of at least 5 characters');
      }
      if (effectiveRefundMethod === 'STORE_CREDIT' && !storeCreditAvailable) {
        throw new Error('Store credit requires a sale linked to a customer');
      }
      if (tenderMismatchReasons[effectiveRefundMethod]) {
        throw new Error(tenderMismatchReasons[effectiveRefundMethod]);
      }
      if (effectiveRefundMethod === 'CARD_REVERSAL' && cardReversalRef.trim().length === 0) {
        throw new Error('Enter the bank reference number for the card reversal');
      }

      if (!currentUserId) throw new Error('Session expired, please refresh');
      const body: Record<string, unknown> = {
        // ARGUS #98: the lookup accepts a printed reference, but the API stores
        // the resolved full id.
        originalSaleId: sale?.id ?? queriedSaleId,
        lines: selectedLines.map((l) => ({
          saleLineId: l.saleLineId,
          variantId: l.variantId,
          quantity: l.quantity,
        })),
        refundMethod: effectiveRefundMethod,
        restockItems,
        reason: reason.trim(),
        ...(effectiveRefundMethod === 'CARD_REVERSAL' && effectiveCustomRefundOption
          ? {
              refundPaymentMethodId: effectiveCustomRefundOption.methodId,
              ...((effectiveCustomRefundOption.accountId ?? refundAccountId)
                ? {
                    refundAccountId:
                      effectiveCustomRefundOption.accountId ?? refundAccountId,
                  }
                : {}),
            }
          : {}),
        // ARGUS #95: a manager/owner authorizes their own return. A non-manager
        // with an explicit `sale:refund` override sends nothing — recording
        // them as the authorizer would fail the manager check in the route.
        ...(canAuthorizeReturn(session?.user?.role) ? { authorizedById: currentUserId } : {}),
      };
      if (effectiveRefundMethod === 'CARD_REVERSAL' && cardReversalRef.trim()) {
        body.cardReversalReference = cardReversalRef.trim();
      }

      const res = await fetch('/api/store/returns', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const json = (await res.json()) as {
        success: boolean;
        data?: { id?: string; refundAmount?: string | number };
        error?: { message: string };
      };
      if (!json.success) throw new Error(json.error?.message ?? 'Failed to process return');
      return { json, expectedTotal: refundPreview?.totalRefund ?? '0.00' };
    },
    onSuccess: ({ json, expectedTotal }) => {
      const serverRefund = Number(json.data?.refundAmount);
      const expected = Number(expectedTotal);
      if (effectiveRefundMethod === 'EXCHANGE' && json.data?.id) {
        const store = useCartStore.getState();
        store.clearCart();
        store.setExchangeCredit(
          json.data.id,
          Number.isFinite(serverRefund) ? serverRefund : expected,
          json.data.id.slice(0, 8).toUpperCase(),
        );
        toast.success('Return processed. Exchange credit applied to the POS cart.');
      } else if (
        Number.isFinite(serverRefund) &&
        Number.isFinite(expected) &&
        Math.abs(serverRefund - expected) > 0.005
      ) {
        toast.warning(
          `Return processed - server refund ${formatRupee(serverRefund)} differs from the preview ${formatRupee(expected)}`,
        );
      } else {
        toast.success('Return processed successfully');
      }
      void qc.invalidateQueries({ queryKey: ['returns'] });
      onSuccess?.();
      resetForm();
      onOpenChange(false);
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : 'Failed to process return');
    },
  });

  function resetForm() {
    setSaleIdInput('');
    setQueriedSaleId('');
    setReturnLines([]);
    setRefundMethod('CASH');
    setRefundPaymentMethodId(undefined);
    setRefundAccountId(undefined);
    setRestockItems(true);
    setReason('');
    setReasonError(null);
    setCardReversalRef('');
    setCardRefError(null);
  }

  // ARGUS #1133: validate on the click so the user sees which field blocked
  // the return. A disabled button (the previous behaviour) explained nothing.
  function handleSubmit() {
    if (isPending) return;
    if (selectedLines.length === 0) {
      toast.error('Select at least one item to return');
      return;
    }
    let invalid = false;
    if (reason.trim().length < 5) {
      setReasonError('Reason is required - at least 5 characters.');
      invalid = true;
    } else {
      setReasonError(null);
    }
    if (effectiveRefundMethod === 'CARD_REVERSAL' && cardReversalRef.trim().length === 0) {
      setCardRefError('Reversal reference number is required for card reversals.');
      invalid = true;
    } else {
      setCardRefError(null);
    }
    if (invalid) return;
    submitReturn();
  }

  const canSubmit = !isPending;

  return (
    <Sheet
      open={open}
      onOpenChange={(v) => {
        if (!isPending) {
          if (!v) resetForm();
          onOpenChange(v);
        }
      }}
    >
      <SheetContent className="flex w-full flex-col overflow-hidden sm:max-w-lg">
        <SheetHeader className="shrink-0">
          <SheetTitle className="font-display text-espresso">Process Return</SheetTitle>
        </SheetHeader>

        <div className="flex flex-1 flex-col gap-4 overflow-y-auto px-4 py-4">
          {/* Sale lookup */}
          <div>
            <Label htmlFor="sale-id-input" className="mb-1.5 block text-xs font-semibold text-espresso">
              Original Sale Reference
            </Label>
            <div className="flex gap-2">
              <Input
                id="sale-id-input"
                value={saleIdInput}
                onChange={(e) => setSaleIdInput(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && lookupSale()}
                placeholder="Paste sale reference or ID…"
                className="flex-1"
              />
              <Button
                type="button"
                variant="outline"
                onClick={lookupSale}
                disabled={!saleIdInput.trim() || saleFetching}
              >
                {saleFetching ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Search className="h-4 w-4" />
                )}
              </Button>
            </div>
          </div>

          {/* Error */}
          {saleError && (
            <div
              role="alert"
              className="flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800"
            >
              <AlertTriangle className="h-4 w-4 shrink-0" />
              {saleError instanceof Error ? saleError.message : 'Sale not found'}
            </div>
          )}

          {/* Sale lines */}
          {sale && returnLines.length === 0 && (
            <p className="rounded-lg border border-mist bg-linen px-3 py-2 text-sm text-sand-ink">
              All items on this sale have already been returned.
            </p>
          )}

          {returnLines.length > 0 && (
            <div>
              <p className="mb-2 text-xs font-semibold text-espresso">
                Select items to return
                {sale && (
                  <span className="ml-1.5 font-normal text-sand-ink">
                    - Sale {sale.id.slice(0, 8).toUpperCase()} · {formatRupee(parseFloat(sale.totalAmount))}
                  </span>
                )}
              </p>
              <div className="divide-y divide-mist/40 rounded-lg border border-mist">
                {returnLines.map((line, idx) => (
                  <div key={line.saleLineId} className="flex items-center gap-3 px-3 py-2">
                    <input
                      type="checkbox"
                      id={`return-line-${idx}`}
                      checked={line.enabled}
                      onChange={(e) =>
                        setReturnLines((prev) =>
                          prev.map((l, i) => (i === idx ? { ...l, enabled: e.target.checked } : l)),
                        )
                      }
                      className="h-4 w-4 accent-terracotta"
                    />
                    <label htmlFor={`return-line-${idx}`} className="min-w-0 flex-1 cursor-pointer">
                      <p className="truncate text-sm font-medium text-espresso">{line.productName}</p>
                      <p className="text-xs text-sand-ink">
                        {line.variantDesc} · {line.sku}
                      </p>
                      {previewByLine.get(line.saleLineId) ? (
                        <p className="text-xs font-mono text-espresso/70">
                          Refund{' '}
                          {formatRupee(
                            Number(previewByLine.get(line.saleLineId)!.lineRefundAmount),
                          )}
                        </p>
                      ) : null}
                    </label>
                    <div className="flex shrink-0 items-center gap-1">
                      <Input
                        type="number"
                        min="1"
                        max={line.maxQty}
                        value={line.quantity}
                        disabled={!line.enabled}
                        onChange={(e) =>
                          setReturnLines((prev) =>
                            prev.map((l, i) =>
                              i === idx
                                ? { ...l, quantity: Math.min(Math.max(1, parseInt(e.target.value) || 1), l.maxQty) }
                                : l,
                            ),
                          )
                        }
                        className="h-8 w-16 text-center"
                      />
                      <span className="text-xs text-sand-ink">/ {line.maxQty}</span>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {returnLines.length > 0 && (
            <div className="rounded-lg border border-mist bg-linen/50 p-3">
              <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-sand-ink">
                Refund preview
              </p>
              {selectedLines.length === 0 || !refundPreview ? (
                <p className="text-sm text-sand-ink">
                  Select at least one item and quantity to see the refund.
                </p>
              ) : (
                <div className="space-y-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-espresso">
                    <span>Goods (after discounts)</span>
                    <span className="font-mono">
                      {formatRupee(Number(refundPreview.goodsSubtotal))}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-espresso">
                    <span>Tax refunded</span>
                    <span className="font-mono">
                      {formatRupee(Number(refundPreview.taxTotal))}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2 border-t border-mist/50 pt-1.5 text-sm font-semibold text-espresso">
                    <span>Total refund</span>
                    <span className="font-mono text-base">
                      {formatRupee(Number(refundPreview.totalRefund))}
                    </span>
                  </div>
                  <p className="text-xs text-espresso/70">Refund via {refundDestination}</p>
                  <p className="text-[11px] text-mist-ink">
                    Preview only - the server recalculates and stores the final refund.
                  </p>
                </div>
              )}
            </div>
          )}

          {returnLines.length > 0 && (
            <>
              {/* Refund method */}
              <div>
                <Label className="mb-2 block text-xs font-semibold text-espresso">Refund Method</Label>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {(['CASH', 'CARD_REVERSAL', 'STORE_CREDIT', 'EXCHANGE'] as const)
                    .filter((m) => !(m === 'CARD_REVERSAL' && customRefundOptions.length > 0))
                    .map((m) => {
                    const unavailableReason =
                      m === 'STORE_CREDIT' && !storeCreditAvailable
                        ? 'Not available: the original sale is not linked to a customer'
                        : tenderMismatchReasons[m];
                    const unavailable = unavailableReason !== undefined;
                    const label =
                      m === 'CARD_REVERSAL'
                        ? 'Card Reversal'
                        : m === 'STORE_CREDIT'
                          ? 'Store Credit'
                          : m === 'EXCHANGE'
                            ? 'Exchange'
                            : 'Cash';
                    return (
                      <button
                        key={m}
                        type="button"
                        disabled={unavailable}
                        title={unavailableReason}
                        onClick={() => {
                          setRefundMethod(m);
                          setRefundPaymentMethodId(undefined);
                          setRefundAccountId(undefined);
                        }}
                        className={`flex items-center justify-center gap-1.5 rounded-md border py-2 text-xs font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${
                          effectiveRefundMethod === m &&
                          !(m === 'CARD_REVERSAL' && effectiveCustomRefundOption)
                            ? 'border-terracotta bg-terracotta/10 text-terracotta'
                            : 'border-mist text-sand-ink hover:border-terracotta/50 hover:text-espresso'
                        }`}
                      >
                        {m === 'EXCHANGE' && <ArrowLeftRight className="h-3.5 w-3.5" />}
                        {label}
                      </button>
                    );
                  })}
                  {customRefundOptions.map((option) => {
                    const unavailableReason = tenderMismatchReasons.CARD_REVERSAL;
                    const unavailable = unavailableReason !== undefined;
                    const selected =
                      effectiveRefundMethod === 'CARD_REVERSAL' &&
                      effectiveCustomRefundOption?.methodId === option.methodId;
                    return (
                      <button
                        key={option.methodId}
                        type="button"
                        disabled={unavailable}
                        title={unavailableReason}
                        onClick={() => {
                          setRefundMethod('CARD_REVERSAL');
                          setRefundPaymentMethodId(option.methodId);
                          setRefundAccountId(option.accountId ?? undefined);
                        }}
                        className={`flex items-center justify-center gap-1.5 rounded-md border px-2 py-2 text-xs font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${
                          selected
                            ? 'border-terracotta bg-terracotta/10 text-terracotta'
                            : 'border-mist text-sand-ink hover:border-terracotta/50 hover:text-espresso'
                        }`}
                      >
                        {option.methodName} Reversal
                      </button>
                    );
                  })}
                </div>
                {effectiveRefundMethod === 'EXCHANGE' && (
                  <p className="mt-1.5 text-[11px] text-mist-ink">
                    The refund becomes exchange credit on the POS cart. Complete the
                    replacement sale in the POS.
                  </p>
                )}
                {!storeCreditAvailable && (
                  <p className="mt-1.5 text-[11px] text-mist-ink">
                    Store credit needs a sale linked to a customer.
                  </p>
                )}
                {tenderMismatchReasons[effectiveRefundMethod] && (
                  <p className="mt-1.5 text-[11px] text-[#9B2226]">
                    {tenderMismatchReasons[effectiveRefundMethod]}
                  </p>
                )}
              </div>

              {/* Card reversal reference */}
              {effectiveRefundMethod === 'CARD_REVERSAL' && (
                <div>
                  <Label htmlFor="card-reversal-ref" className="mb-1.5 block text-xs font-semibold text-espresso">
                    Reversal Reference <span className="text-terracotta">*</span>
                  </Label>
                  <Input
                    id="card-reversal-ref"
                    value={cardReversalRef}
                    onChange={(e) => {
                      setCardReversalRef(e.target.value);
                      if (cardRefError) setCardRefError(null);
                    }}
                    placeholder="Bank reference number"
                    maxLength={50}
                    aria-invalid={cardRefError ? true : undefined}
                    aria-describedby={cardRefError ? 'card-reversal-ref-error' : undefined}
                    className={cardRefError ? 'border-red-300 focus-visible:ring-red-200' : undefined}
                  />
                  {cardRefError && (
                    <p id="card-reversal-ref-error" role="alert" className="mt-1.5 text-xs text-red-700">
                      {cardRefError}
                    </p>
                  )}
                </div>
              )}

              {/* Restock toggle */}
              <div className="flex items-center gap-3">
                <input
                  type="checkbox"
                  id="restock-items"
                  checked={restockItems}
                  onChange={(e) => setRestockItems(e.target.checked)}
                  className="h-4 w-4 accent-terracotta"
                />
                <label htmlFor="restock-items" className="cursor-pointer text-sm text-espresso">
                  Return items to stock
                </label>
              </div>

              {/* Reason */}
              <div>
                <Label htmlFor="return-reason" className="mb-1.5 block text-xs font-semibold text-espresso">
                  Reason <span className="font-normal text-sand-ink">(required, min 5 characters)</span>
                </Label>
                <Input
                  id="return-reason"
                  value={reason}
                  onChange={(e) => {
                    setReason(e.target.value);
                    if (reasonError) setReasonError(null);
                  }}
                  onBlur={() => {
                    if (reason.trim().length > 0 && reason.trim().length < 5) {
                      setReasonError('Reason is required - at least 5 characters.');
                    }
                  }}
                  placeholder="e.g. Customer changed mind, defective item…"
                  maxLength={200}
                  aria-invalid={reasonError ? true : undefined}
                  aria-describedby={reasonError ? 'return-reason-error' : undefined}
                  className={reasonError ? 'border-red-300 focus-visible:ring-red-200' : undefined}
                />
                {reasonError && (
                  <p id="return-reason-error" role="alert" className="mt-1.5 text-xs text-red-700">
                    {reasonError}
                  </p>
                )}
              </div>
            </>
          )}
        </div>

        <SheetFooter className="shrink-0 gap-2 pt-2">
          <Button
            variant="outline"
            onClick={() => {
              resetForm();
              onOpenChange(false);
            }}
            disabled={isPending}
          >
            Cancel
          </Button>
          <Button
            onClick={handleSubmit}
            disabled={!canSubmit}
            className="bg-espresso text-pearl hover:bg-espresso/90"
          >
            {isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            Process Return
          </Button>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}
