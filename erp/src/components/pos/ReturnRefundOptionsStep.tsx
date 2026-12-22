'use client';

import { Banknote, CreditCard, Tag, ArrowLeftRight, Wallet } from 'lucide-react';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { formatRupee } from '@/lib/format';
import type { ReturnRefundMethod } from '@/generated/prisma/client';
import type { CustomRefundOption } from '@/lib/services/returnTender.core';
import type Decimal from 'decimal.js';

interface ReturnRefundOptionsStepProps {
  refundTotal: Decimal;
  refundMethod: ReturnRefundMethod;
  cardReversalReference: string;
  reason: string;
  /** Store credit needs a customer to hold the balance (guest sales cannot). */
  storeCreditAvailable: boolean;
  /**
   * Reasons a tender-based method cannot be used on this sale (ARGUS #96).
   * Methods without an entry are selectable.
   */
  tenderMismatchReasons?: Partial<Record<ReturnRefundMethod, string>> | undefined;
  /** Custom gateway methods used on the original sale (exact account refund). */
  customOptions?: CustomRefundOption[] | undefined;
  selectedCustomMethodId?: string | undefined;
  onChange: (patch: Partial<{
    refundMethod: ReturnRefundMethod;
    cardReversalReference: string;
    reason: string;
    refundPaymentMethodId: string | undefined;
    refundAccountId: string | undefined;
  }>) => void;
}

const METHODS: {
  value: ReturnRefundMethod;
  label: string;
  description: string;
  icon: React.ComponentType<{ className?: string }>;
}[] = [
  { value: 'CASH', label: 'Cash', description: 'Return money to the customer from the cash drawer immediately.', icon: Banknote },
  { value: 'CARD_REVERSAL', label: 'Card Reversal', description: 'Process a manual reversal on the card terminal and record the reference number.', icon: CreditCard },
  { value: 'STORE_CREDIT', label: 'Store Credit', description: 'Issue a credit note. The customer can redeem it on a future purchase.', icon: Tag },
  { value: 'EXCHANGE', label: 'Exchange Items', description: 'Return these items and apply the refund value toward new items immediately.', icon: ArrowLeftRight },
];

export function ReturnRefundOptionsStep({
  refundTotal,
  refundMethod,
  cardReversalReference,
  reason,
  storeCreditAvailable,
  tenderMismatchReasons,
  customOptions = [],
  selectedCustomMethodId,
  onChange,
}: ReturnRefundOptionsStepProps) {
  const hasCustomDigital = customOptions.length > 0;
  const visibleMethods = hasCustomDigital
    ? METHODS.filter((method) => method.value !== 'CARD_REVERSAL')
    : METHODS;
  const showReferenceInput = refundMethod === 'CARD_REVERSAL';

  return (
    <div className="space-y-5">
      {/* Refund total header - hidden during exchange */}
      {refundMethod !== 'EXCHANGE' ? (
        <div className="rounded-lg border border-sand bg-linen p-4 text-center">
          <p className="font-body text-xs text-mist-ink uppercase tracking-wide mb-1">
            Refund Amount
          </p>
          <p className="font-mono text-2xl font-bold text-espresso">
            {formatRupee(refundTotal.toNumber())}
          </p>
        </div>
      ) : (
        <div className="rounded-lg border border-terracotta/30 bg-terracotta/5 p-4 text-center">
          <p className="font-body text-sm text-terracotta">
            The refund value of {formatRupee(refundTotal.toNumber())} will be applied as credit on the next cart.
          </p>
        </div>
      )}

      {/* Refund method selection */}
      <div className="space-y-2">
        {visibleMethods.map((method) => {
          const Icon = method.icon;
          const isSelected = refundMethod === method.value;
          const unavailableReason =
            method.value === 'STORE_CREDIT' && !storeCreditAvailable
              ? 'Not available: the original sale is not linked to a customer.'
              : tenderMismatchReasons?.[method.value];
          const unavailable = unavailableReason !== undefined;

          return (
            <div key={method.value}>
              <button
                type="button"
                disabled={unavailable}
                onClick={() => {
                  if (!unavailable) {
                    onChange({
                      refundMethod: method.value,
                      refundPaymentMethodId: undefined,
                      refundAccountId: undefined,
                    });
                  }
                }}
                className={`w-full flex items-start gap-3 p-3 rounded-lg border transition-colors text-left disabled:cursor-not-allowed disabled:opacity-50 ${
                  isSelected
                    ? 'border-terracotta bg-terracotta/5'
                    : 'border-mist/30 bg-white hover:bg-linen/50'
                }`}
              >
                <div
                  className={`flex items-center justify-center w-8 h-8 rounded-full mt-0.5 ${
                    isSelected ? 'bg-terracotta text-white' : 'bg-mist/20 text-mist-ink'
                  }`}
                >
                  <Icon className="h-4 w-4" />
                </div>
                <div className="flex-1">
                  <p className={`font-body text-sm font-medium ${isSelected ? 'text-espresso' : 'text-espresso/80'}`}>
                    {method.label}
                  </p>
                  <p className="font-body text-xs text-mist-ink mt-0.5">
                    {unavailableReason ?? method.description}
                  </p>
                </div>
                <div
                  className={`w-4 h-4 rounded-full border-2 mt-1 flex items-center justify-center ${
                    isSelected ? 'border-terracotta' : 'border-mist'
                  }`}
                >
                  {isSelected && <div className="w-2 h-2 rounded-full bg-terracotta" />}
                </div>
              </button>

              {/* Store credit note */}
              {method.value === 'STORE_CREDIT' && isSelected && (
                <p className="ml-11 mt-2 mb-1 font-body text-xs text-mist-ink">
                  The credit is added to the customer&apos;s balance and can be redeemed
                  at checkout immediately.
                </p>
              )}
            </div>
          );
        })}

        {/* Custom gateway refund options (refund to the exact original account) */}
        {customOptions.map((option) => {
          const isSelected =
            refundMethod === 'CARD_REVERSAL' && selectedCustomMethodId === option.methodId;
          const unavailableReason = tenderMismatchReasons?.CARD_REVERSAL;
          const unavailable = unavailableReason !== undefined;
          return (
            <div key={option.methodId}>
              <button
                type="button"
                disabled={unavailable}
                onClick={() => {
                  if (!unavailable) {
                    onChange({
                      refundMethod: 'CARD_REVERSAL',
                      refundPaymentMethodId: option.methodId,
                      refundAccountId: option.accountId ?? undefined,
                    });
                  }
                }}
                className={`w-full flex items-start gap-3 p-3 rounded-lg border transition-colors text-left disabled:cursor-not-allowed disabled:opacity-50 ${
                  isSelected
                    ? 'border-terracotta bg-terracotta/5'
                    : 'border-mist/30 bg-white hover:bg-linen/50'
                }`}
              >
                <div
                  className={`flex items-center justify-center w-8 h-8 rounded-full mt-0.5 ${
                    isSelected ? 'bg-terracotta text-white' : 'bg-mist/20 text-mist-ink'
                  }`}
                >
                  <Wallet className="h-4 w-4" />
                </div>
                <div className="flex-1">
                  <p className={`font-body text-sm font-medium ${isSelected ? 'text-espresso' : 'text-espresso/80'}`}>
                    {option.methodName} Reversal
                  </p>
                  <p className="font-body text-xs text-mist-ink mt-0.5">
                    {unavailableReason ??
                      `Refund to ${option.accountName ?? `${option.methodName} account`} (original payment account).`}
                  </p>
                </div>
                <div
                  className={`w-4 h-4 rounded-full border-2 mt-1 flex items-center justify-center ${
                    isSelected ? 'border-terracotta' : 'border-mist'
                  }`}
                >
                  {isSelected && <div className="w-2 h-2 rounded-full bg-terracotta" />}
                </div>
              </button>
            </div>
          );
        })}

        {/* Card / gateway reversal reference */}
        {showReferenceInput && (
          <div className="ml-11 mt-2 mb-1">
            <Label htmlFor="card-ref" className="font-body text-xs text-espresso">
              Reversal Reference Number
            </Label>
            <Input
              id="card-ref"
              value={cardReversalReference}
              onChange={(e) => onChange({ cardReversalReference: e.target.value })}
              maxLength={50}
              placeholder="Enter payment reversal / transaction reference"
              className="mt-1 font-mono text-sm"
            />
          </div>
        )}
      </div>

      {/* Return reason */}
      <div className="space-y-1.5">
        <Label htmlFor="return-reason" className="font-body text-sm text-espresso">
          Return Reason
        </Label>
        <Textarea
          id="return-reason"
          value={reason}
          onChange={(e) => onChange({ reason: e.target.value.slice(0, 200) })}
          placeholder="Customer changed their mind - wrong size"
          maxLength={200}
          rows={3}
          className="font-body text-sm resize-none"
        />
        <p className="font-body text-[11px] text-mist-ink text-right">
          {reason.length} / 200
        </p>
      </div>
    </div>
  );
}
