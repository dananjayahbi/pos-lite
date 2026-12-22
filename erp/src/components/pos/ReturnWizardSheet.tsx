'use client';

import { useState, useCallback, useMemo } from 'react';
import { useSession } from 'next-auth/react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useCartStore } from '@/stores/cartStore';
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { canAuthorizeReturn } from '@/components/returns/returnAuthorizer';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { ReturnItemSelectionStep } from '@/components/pos/ReturnItemSelectionStep';
import { ReturnRefundOptionsStep } from '@/components/pos/ReturnRefundOptionsStep';
import { ReturnReceiptDialog } from '@/components/pos/ReturnReceiptDialog';
import { computeReturnRefund } from '@/lib/services/returnRefund.core';
import {
  REFUND_METHODS,
  customRefundOptionsForSale,
  defaultRefundMethodForSale,
  refundMethodTenderMismatchReason,
  type SaleTenderSnapshot,
} from '@/lib/services/returnTender.core';
import type { ReturnRefundMethod } from '@/generated/prisma/client';
import Decimal from 'decimal.js';
import { toast } from 'sonner';

interface SelectedLine {
  saleLineId: string;
  variantId: string;
  quantity: number;
}

interface ReturnWizardSheetProps {
  saleId: string | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onReturnComplete: () => void;
}

export function ReturnWizardSheet({ saleId, open, onOpenChange, onReturnComplete }: ReturnWizardSheetProps) {
  const [step, setStep] = useState<1 | 2>(1);
  const [selectedLines, setSelectedLines] = useState<SelectedLine[]>([]);
  const [refundMethod, setRefundMethod] = useState<ReturnRefundMethod>('CASH');
  const [refundPaymentMethodId, setRefundPaymentMethodId] = useState<string | undefined>(
    undefined,
  );
  const [refundAccountId, setRefundAccountId] = useState<string | undefined>(undefined);
  const [cardReversalReference, setCardReversalReference] = useState('');
  const [restockItems, setRestockItems] = useState(true);
  const [reason, setReason] = useState('');
  const [showAbandonConfirm, setShowAbandonConfirm] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [receiptState, setReceiptState] = useState<{
    returnId: string;
    refundAmount: number | string;
    refundMethod: string;
  } | null>(null);
  const queryClient = useQueryClient();
  const { data: session } = useSession();
  // ARGUS #95: attribute the return to the signed-in manager/owner. A cashier
  // (or any non-manager holding an explicit `sale:refund` override) cannot
  // authorize a refund, so no authorizer is sent — the record stays null and
  // the history surfaces render "Not recorded".
  const authorizedById = canAuthorizeReturn(session?.user?.role)
    ? session?.user?.id
    : undefined;

  const { data: saleData, isLoading, error, refetch } = useQuery({
    queryKey: ['sale-return', saleId],
    queryFn: async () => {
      const res = await fetch(`/api/store/sales/${saleId}`);
      if (!res.ok) throw new Error('Failed to fetch sale');
      const json = await res.json() as { success: boolean; data: Record<string, unknown> };
      return json.data;
    },
    enabled: open && saleId !== null,
  });

  // Store credit is issued to the sale's customer; a guest sale has nobody to
  // hold the balance, so the method is unavailable (the API rejects it too).
  const saleHasCustomer = Boolean(
    (saleData as { customer?: { id?: string } | null } | undefined)?.customer?.id,
  );
  const customRefundOptions = useMemo(
    () => customRefundOptionsForSale(saleData as SaleTenderSnapshot | undefined),
    [saleData],
  );

  // ARGUS #96: cash/card refunds are only offered for a tender the sale
  // actually collected. Store credit/exchange remain available.
  const tenderMismatchReasons = useMemo(() => {
    const reasons: Partial<Record<ReturnRefundMethod, string>> = {};
    if (!saleData) return reasons;
    for (const method of REFUND_METHODS) {
      const reason = refundMethodTenderMismatchReason(
        method,
        saleData as SaleTenderSnapshot,
      );
      if (reason) reasons[method] = reason;
    }
    return reasons;
  }, [saleData]);

  // Derived, never synced via an effect: an invalid choice falls back to the
  // most truthful method for this sale without cascading renders.
  const effectiveRefundMethod: ReturnRefundMethod =
    !(refundMethod === 'STORE_CREDIT' && !saleHasCustomer) &&
    !tenderMismatchReasons[refundMethod]
      ? refundMethod
      : defaultRefundMethodForSale(saleData as SaleTenderSnapshot, {
          storeCreditAvailable: saleHasCustomer,
        });

  const effectiveCustomRefundOption =
    effectiveRefundMethod === 'CARD_REVERSAL'
      ? (customRefundOptions.find((option) => option.methodId === refundPaymentMethodId) ??
        customRefundOptions[0])
      : undefined;

  const resetWizard = useCallback(() => {
    setStep(1);
    setSelectedLines([]);
    setRefundMethod('CASH');
    setRefundPaymentMethodId(undefined);
    setRefundAccountId(undefined);
    setCardReversalReference('');
    setRestockItems(true);
    setReason('');
    setShowAbandonConfirm(false);
    setReceiptState(null);
  }, []);

  const handleOpenChange = (newOpen: boolean) => {
    if (!newOpen) {
      if (step >= 2) {
        setShowAbandonConfirm(true);
        return;
      }
      resetWizard();
      onOpenChange(false);
    } else {
      onOpenChange(true);
    }
  };

  const handleAbandon = () => {
    resetWizard();
    onOpenChange(false);
  };

  const handleSubmit = async () => {
    if (!saleId) return;
    if (effectiveRefundMethod === 'STORE_CREDIT' && !saleHasCustomer) {
      toast.error('Store credit requires a sale linked to a customer');
      return;
    }
    if (tenderMismatchReasons[effectiveRefundMethod]) {
      toast.error(tenderMismatchReasons[effectiveRefundMethod]);
      return;
    }

    setIsSubmitting(true);
    try {
      const res = await fetch('/api/store/returns', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          originalSaleId: saleId,
          lines: selectedLines.map((l) => ({
            saleLineId: l.saleLineId,
            variantId: l.variantId,
            quantity: l.quantity,
          })),
          refundMethod: effectiveRefundMethod,
          restockItems,
          reason,
          ...(authorizedById ? { authorizedById } : {}),
          ...(effectiveRefundMethod === 'CARD_REVERSAL' && effectiveCustomRefundOption
            ? {
                refundPaymentMethodId: effectiveCustomRefundOption.methodId,
                ...((effectiveCustomRefundOption.accountId ?? refundAccountId)
                  ? { refundAccountId: effectiveCustomRefundOption.accountId ?? refundAccountId }
                  : {}),
              }
            : {}),
          ...(effectiveRefundMethod === 'CARD_REVERSAL' && cardReversalReference
            ? { cardReversalReference }
            : {}),
        }),
      });

      if (!res.ok) {
        const json = (await res.json().catch(() => null)) as {
          error?: { message?: string };
        } | null;
        toast.error(json?.error?.message ?? 'Failed to process return');
        return;
      }

      const json = (await res.json()) as { success: boolean; data: { id: string; refundAmount: number | string } };
      const returnRecord = json.data;

      void queryClient.invalidateQueries({ queryKey: ['sale-history'] });

      if (effectiveRefundMethod === 'EXCHANGE') {
        const store = useCartStore.getState();
        store.clearCart();
        store.setExchangeCredit(
          returnRecord.id,
          Number(returnRecord.refundAmount),
          returnRecord.id.slice(0, 8).toUpperCase(),
        );
        toast.success('Return processed. Exchange credit applied to cart.');
      } else {
        toast.success('Return processed successfully.');
        setReceiptState({
          returnId: returnRecord.id,
          refundAmount: returnRecord.refundAmount,
          refundMethod:
            effectiveRefundMethod === 'CARD_REVERSAL' && effectiveCustomRefundOption
              ? `${effectiveCustomRefundOption.methodName} Reversal`
              : effectiveRefundMethod,
        });
        return;
      }

      resetWizard();
      onOpenChange(false);
      onReturnComplete();
    } catch {
      toast.error('Network error. Please try again.');
    } finally {
      setIsSubmitting(false);
    }
  };

  // Compute refund total from selected lines, including the tax collected.
  // Uses the same pure calculation as the API so the preview and the saved
  // refund always agree.
  const refundTotal = useMemo(() => {
    if (!saleData) return new Decimal(0);
    const sale = saleData as {
      taxAmount?: number | string;
      discountAmount?: number | string;
      lines: Array<{
        id: string;
        quantity: number;
        lineTotalAfterDiscount: number | string;
        lineTax?: number | string | null;
        returnedQuantity?: number;
        returnedRefundAmount?: number | string | null;
        returnedTaxAmount?: number | string | null;
      }>;
    };
    return computeReturnRefund(
      {
        lines: sale.lines,
        taxAmount: sale.taxAmount ?? 0,
        discountAmount: sale.discountAmount ?? 0,
      },
      selectedLines.map((line) => ({
        saleLineId: line.saleLineId,
        quantity: line.quantity,
      })),
    ).totalRefund;
  }, [saleData, selectedLines]);
  const hasSelectedItems = selectedLines.some((l) => l.quantity > 0);

  const stepLabels = ['Select Items', 'Refund Options'];

  return (
    <>
    <Sheet open={open} onOpenChange={handleOpenChange}>
      <SheetContent
        side="right"
        className="w-full sm:max-w-xl flex flex-col p-0"
        onInteractOutside={(e) => {
          if (step >= 2) e.preventDefault();
        }}
        onEscapeKeyDown={(e) => {
          if (step >= 2) {
            e.preventDefault();
            setShowAbandonConfirm(true);
          }
        }}
      >
        <SheetHeader className="px-6 py-4 border-b border-mist/30 bg-linen">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <SheetTitle className="font-display text-lg text-espresso">
              Return Items
            </SheetTitle>
          </div>
          {/* Step indicator */}
          <div className="flex items-center gap-2 mt-3">
            {stepLabels.map((label, i) => {
              const stepNum = (i + 1) as 1 | 2;
              const isActive = step === stepNum;
              const isCompleted = step > stepNum;
              return (
                <div key={label} className="flex items-center gap-2">
                  {i > 0 && (
                    <div className={`h-px w-6 ${isCompleted ? 'bg-terracotta' : 'bg-mist/50'}`} />
                  )}
                  <div className="flex items-center gap-1.5">
                    <div
                      className={`flex items-center justify-center w-6 h-6 rounded-full text-xs font-body font-medium ${
                        isActive
                          ? 'bg-terracotta text-white'
                          : isCompleted
                            ? 'bg-terracotta/20 text-terracotta'
                            : 'bg-mist/30 text-mist-ink'
                      }`}
                    >
                      {stepNum}
                    </div>
                    <span
                      className={`text-xs font-body ${
                        isActive ? 'text-espresso font-medium' : 'text-mist-ink'
                      }`}
                    >
                      {label}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        </SheetHeader>

        {/* Content area */}
        <div className="flex-1 overflow-y-auto px-6 py-4">
          {/* Abandon confirmation overlay */}
          {showAbandonConfirm && (
            <div className="absolute inset-0 z-50 bg-white/90 flex items-center justify-center p-6">
              <div className="text-center space-y-4">
                <p className="font-body text-sm text-espresso">
                  You have an in-progress return. Are you sure you want to cancel?
                </p>
                <div className="flex items-center justify-center gap-3">
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => setShowAbandonConfirm(false)}
                  >
                    Continue Return
                  </Button>
                  <Button
                    size="sm"
                    className="bg-[#9B2226] text-white hover:bg-[#9B2226]/90"
                    onClick={handleAbandon}
                  >
                    Abandon Return
                  </Button>
                </div>
              </div>
            </div>
          )}

          {isLoading ? (
            <div className="space-y-3">
              {Array.from({ length: 4 }).map((_, i) => (
                <Skeleton key={i} className="h-12 rounded bg-linen" />
              ))}
            </div>
          ) : error ? (
            <div className="text-center py-8 space-y-3">
              <p className="font-body text-sm text-[#9B2226]">Failed to load sale details</p>
              <Button variant="outline" size="sm" onClick={() => void refetch()}>
                Retry
              </Button>
            </div>
          ) : saleData ? (
            <>
              {step === 1 && (
                <ReturnItemSelectionStep
                  sale={saleData as never}
                  value={selectedLines}
                  restockItems={restockItems}
                  onChange={(lines, restock) => {
                    setSelectedLines(lines);
                    setRestockItems(restock);
                  }}
                />
              )}
              {step === 2 && (
                <ReturnRefundOptionsStep
                  refundTotal={refundTotal}
                  refundMethod={effectiveRefundMethod}
                  cardReversalReference={cardReversalReference}
                  reason={reason}
                  storeCreditAvailable={saleHasCustomer}
                  tenderMismatchReasons={tenderMismatchReasons}
                  customOptions={customRefundOptions}
                  selectedCustomMethodId={effectiveCustomRefundOption?.methodId}
                  onChange={(patch) => {
                    if (patch.refundMethod !== undefined) setRefundMethod(patch.refundMethod);
                    if ('refundPaymentMethodId' in patch) {
                      setRefundPaymentMethodId(patch.refundPaymentMethodId);
                    }
                    if ('refundAccountId' in patch) setRefundAccountId(patch.refundAccountId);
                    if (patch.cardReversalReference !== undefined) setCardReversalReference(patch.cardReversalReference);
                    if (patch.reason !== undefined) setReason(patch.reason);
                  }}
                />
              )}
            </>
          ) : null}
        </div>

        {/* Navigation footer */}
        <div className="px-6 py-3 border-t border-mist/30 bg-linen flex flex-wrap items-center justify-between gap-2">
          {step === 1 ? (
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                resetWizard();
                onOpenChange(false);
              }}
            >
              Cancel
            </Button>
          ) : (
            <Button
              variant="outline"
              size="sm"
              onClick={() => setStep((s) => (s - 1) as 1 | 2)}
            >
              ← Back
            </Button>
          )}
          {step === 1 && (
            <Button
              size="sm"
              disabled={!hasSelectedItems}
              onClick={() => setStep(2)}
              className="bg-terracotta text-white hover:bg-terracotta/90"
            >
              Next: Refund Options →
            </Button>
          )}
          {step === 2 && (
            <Button
              size="sm"
              disabled={isSubmitting}
              onClick={handleSubmit}
              className="bg-terracotta text-white hover:bg-terracotta/90"
            >
              {isSubmitting ? 'Processing…' : 'Process Return'}
            </Button>
          )}
        </div>
      </SheetContent>
    </Sheet>

    {receiptState !== null && (
      <ReturnReceiptDialog
        returnId={receiptState.returnId}
        refundAmount={receiptState.refundAmount}
        refundMethod={receiptState.refundMethod}
        open={receiptState !== null}
        onOpenChange={() => {
          resetWizard();
          onOpenChange(false);
          onReturnComplete();
        }}
        onDone={() => {
          resetWizard();
          onOpenChange(false);
          onReturnComplete();
        }}
      />
    )}
    </>
  );
}
