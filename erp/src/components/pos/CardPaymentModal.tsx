'use client';

import { useState, useEffect } from 'react';
import { Loader2, Info } from 'lucide-react';
import { toast } from 'sonner';
import { formatRupee } from '@/lib/format';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import type { PaymentModalProps, CompletedSale } from '@/types/pos.types';
import { effectiveDefaultAccount, type ClientPaymentAccount } from '@/lib/payments/payment-method-client';
import { PosPaymentAccountField } from '@/components/pos/PosPaymentAccountField';

export function CardPaymentModal({
  open,
  onClose,
  onSaleComplete,
  totalAmount,
  salePayload,
  method = 'CARD',
  paymentMethodId,
  methodLabel,
  referenceRequired = false,
  accounts = [],
}: PaymentModalProps & {
  method?: 'CARD' | 'BANK_TRANSFER' | 'COD';
  paymentMethodId?: string | undefined;
  methodLabel?: string | undefined;
  referenceRequired?: boolean;
  accounts?: ClientPaymentAccount[];
}) {
  const isBankTransfer = method === 'BANK_TRANSFER';
  const isCod = method === 'COD';
  const isCustomLabel =
    Boolean(methodLabel) && methodLabel !== 'Card' && methodLabel !== 'Card Payment' && methodLabel !== 'Bank Transfer' && methodLabel !== 'COD';
  const [cardReferenceNumber, setCardReferenceNumber] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [selectedAccountId, setSelectedAccountId] = useState('');
  const effectiveAccount = effectiveDefaultAccount({ accounts }, selectedAccountId);

  // Reset state when dialog closes
  useEffect(() => {
    if (!open) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- dialog close must clear the tender form
      setCardReferenceNumber('');
      setIsSubmitting(false);
    }
  }, [open]);

  const handleClose = () => {
    if (
      isSubmitting &&
      !window.confirm('Are you sure? The sale may still be processing.')
    ) {
      return;
    }
    onClose();
  };

  const handleSubmit = async () => {
    if (isSubmitting) return;
    if (referenceRequired && !cardReferenceNumber.trim()) {
      toast.error(`Enter the reference for ${methodLabel ?? 'this payment'} before confirming`);
      return;
    }
    setIsSubmitting(true);
    try {
      const res = await fetch('/api/store/sales', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...salePayload,
          paymentMethod: method,
          ...(paymentMethodId ? { paymentMethodId } : {}),
          ...(effectiveAccount ? { paymentAccountId: effectiveAccount.id } : {}),
          cardReferenceNumber,
        }),
      });
      const json = (await res.json()) as {
        success: boolean;
        data?: CompletedSale;
        error?: { code: string; message: string };
      };
      if (!res.ok || !json.success) {
        toast.error(json.error?.message ?? 'Failed to complete sale');
        setIsSubmitting(false);
        return;
      }
      onSaleComplete(json.data!);
    } catch {
      toast.error('Network error - please try again');
      setIsSubmitting(false);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) handleClose();
      }}
    >
      <DialogContent
        className="sm:max-w-sm"
        onEscapeKeyDown={(e) => {
          if (isSubmitting) e.preventDefault();
        }}
        onInteractOutside={(e) => {
          if (isSubmitting) e.preventDefault();
        }}
      >
        <DialogHeader>
          <DialogTitle className="font-display">
            {isCod
              ? 'COD Payment'
              : isCustomLabel
                ? `${methodLabel} Payment`
                : isBankTransfer
                  ? 'Bank Transfer'
                  : 'Card Payment'}
          </DialogTitle>
        </DialogHeader>

        <div className="space-y-4">
          {/* Total Due */}
          <div>
            <p className="text-xs font-body uppercase tracking-wide text-mist-ink">
              Total Due
            </p>
            <p className="font-mono text-3xl font-bold text-espresso">
              {formatRupee(totalAmount.toNumber())}
            </p>
          </div>

          {/* Info banner */}
          <div className="rounded-lg border-l-4 border-[#1D4E89] bg-linen p-3">
            <p className="font-body text-sm text-espresso">
              {isCod
                ? 'Record this sale as Cash on Delivery. The courier will collect the amount on delivery and settle it through the courier COD account.'
                : isCustomLabel
                  ? `Confirm the ${methodLabel} payment has been received before recording the sale.`
                  : isBankTransfer
                    ? 'Confirm the transfer has reached the bank account before recording the sale.'
                    : 'Please process the payment on your card machine before confirming here. This system does not connect to the card terminal directly.'}
            </p>
          </div>

          <PosPaymentAccountField
            accounts={accounts}
            value={effectiveAccount?.id ?? ''}
            onChange={setSelectedAccountId}
            disabled={isSubmitting}
          />

          {/* Terminal Reference */}
          <div>
            <div className="mb-1 flex items-center gap-1">
              <label htmlFor="pos-card-reference" className="text-sm font-body text-espresso">
                {referenceRequired ? '' : '(Optional) '}
                {isCod
                  ? 'COD Reference'
                  : isCustomLabel
                    ? `${methodLabel} Reference`
                    : isBankTransfer
                      ? 'Bank transfer reference'
                      : 'Terminal Reference / Approval Code'}
              </label>
              <span title="Used for reconciliation with your card terminal's transaction records">
                <Info className="h-3.5 w-3.5 text-mist-ink cursor-help" />
              </span>
            </div>
            <Input
              id="pos-card-reference"
              type="text"
              autoFocus
              value={cardReferenceNumber}
              onChange={(e) => setCardReferenceNumber(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  void handleSubmit();
                }
              }}
              placeholder={
                referenceRequired
                  ? 'Required before confirming'
                  : isCod
                    ? 'Optional COD reference'
                    : isCustomLabel
                      ? `e.g. ${methodLabel} transaction ID`
                      : 'e.g. 481200'
              }
              maxLength={20}
              className="font-mono"
              aria-keyshortcuts="Enter"
            />
          </div>

          {/* Phase 5 integration slot */}
          {/* Future: PayHere / card terminal integration */}
          <div data-payhere-integration-slot="true" />

          {/* Submit */}
          <Button
            type="button"
            disabled={isSubmitting}
            onClick={handleSubmit}
            className="h-auto w-full py-3 bg-espresso text-pearl font-body text-base font-bold hover:bg-espresso/90"
          >
            {isSubmitting ? (
              <Loader2 className="h-5 w-5 animate-spin" />
            ) : (
              `Confirm ${isBankTransfer ? 'Bank Transfer' : 'Card Payment'} - ${formatRupee(totalAmount.toNumber())}`
            )}
          </Button>

          {/* Cancel */}
          <button
            type="button"
            onClick={handleClose}
            className="w-full text-center font-body text-sm text-mist-ink hover:text-espresso transition-colors"
          >
            Cancel
          </button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
