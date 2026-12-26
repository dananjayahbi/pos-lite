'use client';

import { useState, useEffect, useMemo } from 'react';
import { useSession } from 'next-auth/react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { AlertTriangle, ArrowLeftRight, Loader2, Search } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Sheet, SheetContent, SheetFooter, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { canAuthorizeReturn } from '@/components/returns/returnAuthorizer';
import { isRefundableAccountType } from '@/lib/services/returnTender.core';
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
  variant?: {
    unit?: string;
    unitName?: string;
    unitShortLabel?: string;
    unitAllowDecimal?: boolean;
  } | null;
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
  unitShortLabel?: string | undefined;
  unitAllowDecimal?: boolean | undefined;
}

type RefundOptionMode = 'ACCOUNT' | 'EXCHANGE';

interface RefundAccountOption {
  id: string;
  name: string;
  type: string;
  isDefault?: boolean;
}

const REFUND_ACCOUNT_TYPE_LABELS: Record<string, string> = {
  CASH: 'Cash',
  BANK: 'Bank',
  PAYMENT_GATEWAY: 'Payment Gateway',
  CREDIT_CARD: 'Credit Card',
  WALLET: 'Wallet',
};

interface NewReturnSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSuccess?: () => void;
  initialSaleId?: string | undefined;
}

// ── Component ─────────────────────────────────────────────────────────────────

export function NewReturnSheet({
  open,
  onOpenChange,
  onSuccess,
  initialSaleId,
}: NewReturnSheetProps) {
  const qc = useQueryClient();
  const { data: session } = useSession();
  const currentUserId = session?.user?.id ?? '';

  const [saleIdInput, setSaleIdInput] = useState(initialSaleId ?? '');
  const [queriedSaleId, setQueriedSaleId] = useState(initialSaleId ?? '');
  const [returnLines, setReturnLines] = useState<ReturnLine[]>([]);
  const [refundMode, setRefundMode] = useState<RefundOptionMode>('ACCOUNT');
  const [refundAccountId, setRefundAccountId] = useState<string | undefined>(undefined);
  const [restockItems, setRestockItems] = useState(true);
  const [reason, setReason] = useState('');
  const [reasonError, setReasonError] = useState<string | null>(null);
  const [cardReversalRef, setCardReversalRef] = useState('');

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

  // Prefill and auto-lookup when the Sales page Return action opens this sheet.
  useEffect(() => {
    if (!open || !initialSaleId) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setSaleIdInput(initialSaleId);
    setQueriedSaleId(initialSaleId);
  }, [open, initialSaleId]);

  // Initialise return lines when sale data loads
  useEffect(() => {
    if (!sale) return;
    // Initialize selectable return lines when a looked-up sale loads.
    // eslint-disable-next-line react-hooks/set-state-in-effect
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
          unitShortLabel: l.variant?.unitShortLabel,
          unitAllowDecimal: l.variant?.unitAllowDecimal,
        })),
    );
  }, [sale]);

  const refundAccountsQuery = useQuery<RefundAccountOption[]>({
    queryKey: ['payment-account-destinations', 'return-refund'],
    queryFn: async () => {
      const res = await fetch('/api/store/payment-accounts/destinations');
      if (!res.ok) return [];
      const json = (await res.json()) as {
        success: boolean;
        data?: { accounts?: RefundAccountOption[] };
      };
      return (json.data?.accounts ?? []).filter((account) =>
        isRefundableAccountType(account.type),
      );
    },
    enabled: open,
    staleTime: 60_000,
  });
  const refundAccounts = useMemo(
    () => refundAccountsQuery.data ?? [],
    [refundAccountsQuery.data],
  );

  const selectedLines = returnLines.filter((l) => l.enabled && l.quantity > 0);
  const defaultRefundAccount = useMemo(() => {
    const saleAccountIds = (sale?.payments ?? [])
      .map((payment) => payment.accountId)
      .filter((id): id is string => Boolean(id));
    return (
      refundAccounts.find((account) => saleAccountIds.includes(account.id)) ??
      refundAccounts.find((account) => account.type === 'CASH') ??
      refundAccounts[0]
    );
  }, [refundAccounts, sale]);
  const selectedRefundAccount =
    refundAccounts.find((account) => account.id === refundAccountId) ?? defaultRefundAccount;
  const effectiveRefundMethod: ReturnRefundMethod =
    refundMode === 'EXCHANGE'
      ? 'EXCHANGE'
      : selectedRefundAccount?.type === 'CASH'
        ? 'CASH'
        : 'CARD_REVERSAL';
  const refundAccountIsCash = selectedRefundAccount?.type === 'CASH';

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

  const refundDestination =
    refundMode === 'EXCHANGE'
      ? 'Exchange credit toward a same-item or replacement sale'
      : selectedRefundAccount
        ? `${selectedRefundAccount.name}${cardReversalRef.trim() ? ` · ${cardReversalRef.trim()}` : ''}`
        : 'Select a refund account';

  const { mutate: submitReturn, isPending } = useMutation({
    mutationFn: async () => {
      if (selectedLines.length === 0) throw new Error('Select at least one item to return');
      // ARGUS #1133: the server requires a 5-character reason; validate here so
      // the click produces a visible field error instead of a silent no-op.
      if (reason.trim().length < 5) {
        throw new Error('Enter a reason of at least 5 characters');
      }
      if (refundMode === 'ACCOUNT' && !selectedRefundAccount) {
        throw new Error('Select a refund account');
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
        ...(refundMode === 'ACCOUNT' && selectedRefundAccount
          ? {
              refundAccountId: selectedRefundAccount.id,
              ...(cardReversalRef.trim()
                ? { cardReversalReference: cardReversalRef.trim() }
                : {}),
            }
          : {}),
        // ARGUS #95: a manager/owner authorizes their own return. A non-manager
        // with an explicit `sale:refund` override sends nothing — recording
        // them as the authorizer would fail the manager check in the route.
        ...(canAuthorizeReturn(session?.user?.role) ? { authorizedById: currentUserId } : {}),
      };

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
    setRefundMode('ACCOUNT');
    setRefundAccountId(undefined);
    setRestockItems(true);
    setReason('');
    setReasonError(null);
    setCardReversalRef('');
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
    if (refundMode === 'ACCOUNT' && !selectedRefundAccount) {
      toast.error('Select a refund account');
      invalid = true;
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
                        min={line.unitAllowDecimal ? '0.0001' : '1'}
                        step={line.unitAllowDecimal ? 'any' : 1}
                        max={line.maxQty}
                        value={line.quantity}
                        disabled={!line.enabled}
                        onChange={(e) => {
                          const parsedVal = Number(e.target.value);
                          setReturnLines((prev) =>
                            prev.map((l, i) => {
                              if (i !== idx) return l;
                              if (!Number.isFinite(parsedVal) || parsedVal <= 0) return l;
                              const minVal = l.unitAllowDecimal ? 0.0001 : 1;
                              const nextQty = l.unitAllowDecimal
                                ? Math.min(
                                    Math.max(minVal, Number(parsedVal.toFixed(4))),
                                    l.maxQty,
                                  )
                                : Math.min(Math.max(1, Math.floor(parsedVal)), l.maxQty);
                              return { ...l, quantity: nextQty };
                            }),
                          );
                        }}
                        className="h-8 w-20 text-center"
                      />
                      <span className="text-xs text-sand-ink">
                        / {line.maxQty} {line.unitShortLabel?.trim() ?? ''}
                      </span>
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
              {/* Refund option: one chosen account OR same-item exchange */}
              <div>
                <Label className="mb-2 block text-xs font-semibold text-espresso">Refund Option</Label>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <button
                    type="button"
                    onClick={() => setRefundMode('ACCOUNT')}
                    className={`flex items-center justify-center gap-1.5 rounded-md border px-2 py-2 text-xs font-medium transition-colors ${
                      refundMode === 'ACCOUNT'
                        ? 'border-terracotta bg-terracotta/10 text-terracotta'
                        : 'border-mist text-sand-ink hover:border-terracotta/50 hover:text-espresso'
                    }`}
                  >
                    Refund to Account
                  </button>
                  <button
                    type="button"
                    onClick={() => setRefundMode('EXCHANGE')}
                    className={`flex items-center justify-center gap-1.5 rounded-md border px-2 py-2 text-xs font-medium transition-colors ${
                      refundMode === 'EXCHANGE'
                        ? 'border-terracotta bg-terracotta/10 text-terracotta'
                        : 'border-mist text-sand-ink hover:border-terracotta/50 hover:text-espresso'
                    }`}
                  >
                    <ArrowLeftRight className="h-3.5 w-3.5" />
                    Exchange (Same Item)
                  </button>
                </div>

                {refundMode === 'ACCOUNT' ? (
                  <div className="mt-3 space-y-2">
                    <Label htmlFor="refund-account" className="block text-xs font-semibold text-espresso">
                      Refund Account
                    </Label>
                    <Select
                      value={selectedRefundAccount?.id ?? ''}
                      onValueChange={(accountId) => {
                        setRefundAccountId(accountId);
                        if (
                          refundAccounts.find((account) => account.id === accountId)?.type ===
                          'CASH'
                        ) {
                          setCardReversalRef('');
                        }
                      }}
                      disabled={refundAccountsQuery.isLoading || refundAccounts.length === 0}
                    >
                      <SelectTrigger id="refund-account" className="w-full">
                        <SelectValue
                          placeholder={
                            refundAccountsQuery.isLoading
                              ? 'Loading accounts…'
                              : 'Select refund account'
                          }
                        />
                      </SelectTrigger>
                      <SelectContent>
                        {refundAccounts.map((account) => (
                          <SelectItem key={account.id} value={account.id}>
                            {account.name} · {REFUND_ACCOUNT_TYPE_LABELS[account.type] ?? account.type}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    {!refundAccountsQuery.isLoading && refundAccounts.length === 0 && (
                      <p className="text-[11px] text-[#9B2226]">
                        No active cash, bank or payment gateway account is available for refunds.
                      </p>
                    )}
                    {selectedRefundAccount && !refundAccountIsCash && (
                      <div>
                        <Label
                          htmlFor="card-reversal-ref"
                          className="mb-1.5 block text-xs font-semibold text-espresso"
                        >
                          Bank / Gateway Reference{' '}
                          <span className="font-normal text-sand-ink">(optional)</span>
                        </Label>
                        <Input
                          id="card-reversal-ref"
                          value={cardReversalRef}
                          onChange={(e) => setCardReversalRef(e.target.value)}
                          placeholder="Bank transfer / transaction reference"
                          maxLength={50}
                        />
                      </div>
                    )}
                    <p className="text-[11px] text-mist-ink">
                      The full refund will be posted to this one account only. Works for cash,
                      bank transfer, gateway and split-paid sales.
                    </p>
                  </div>
                ) : (
                  <p className="mt-2 text-[11px] text-mist-ink">
                    The refund becomes exchange credit on the POS cart and for the linked customer
                    in New Sale. Complete the replacement sale to use it.
                  </p>
                )}
              </div>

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
