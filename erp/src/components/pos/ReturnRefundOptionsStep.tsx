'use client';

import { Banknote, ArrowLeftRight, Wallet } from 'lucide-react';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { formatRupee } from '@/lib/format';
import type Decimal from 'decimal.js';

export type ReturnRefundMode = 'ACCOUNT' | 'EXCHANGE';

export interface RefundAccountChoice {
  id: string;
  name: string;
  type: string;
}

const ACCOUNT_TYPE_LABELS: Record<string, string> = {
  CASH: 'Cash',
  BANK: 'Bank',
  PAYMENT_GATEWAY: 'Payment Gateway',
  CREDIT_CARD: 'Credit Card',
  WALLET: 'Wallet',
};

interface ReturnRefundOptionsStepProps {
  refundTotal: Decimal;
  refundMode: ReturnRefundMode;
  refundAccountId: string | undefined;
  accounts: RefundAccountChoice[];
  accountsLoading?: boolean;
  cardReversalReference: string;
  reason: string;
  onChange: (
    patch: Partial<{
      refundMode: ReturnRefundMode;
      refundAccountId: string | undefined;
      cardReversalReference: string;
      reason: string;
    }>,
  ) => void;
}

export function ReturnRefundOptionsStep({
  refundTotal,
  refundMode,
  refundAccountId,
  accounts,
  accountsLoading = false,
  cardReversalReference,
  reason,
  onChange,
}: ReturnRefundOptionsStepProps) {
  const selectedAccount = accounts.find((account) => account.id === refundAccountId) ?? accounts[0];
  const isCashAccount = selectedAccount?.type === 'CASH';

  return (
    <div className="space-y-5">
      {/* Refund total header - hidden during exchange */}
      {refundMode === 'ACCOUNT' ? (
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
            The refund value of {formatRupee(refundTotal.toNumber())} will be applied as exchange
            credit on the next sale.
          </p>
        </div>
      )}

      {/* Refund option selection */}
      <div className="space-y-2">
        <button
          type="button"
          onClick={() => onChange({ refundMode: 'ACCOUNT' })}
          className={`w-full flex items-start gap-3 p-3 rounded-lg border transition-colors text-left ${
            refundMode === 'ACCOUNT'
              ? 'border-terracotta bg-terracotta/5'
              : 'border-mist/30 bg-white hover:bg-linen/50'
          }`}
        >
          <div
            className={`flex items-center justify-center w-8 h-8 rounded-full mt-0.5 ${
              refundMode === 'ACCOUNT' ? 'bg-terracotta text-white' : 'bg-mist/20 text-mist-ink'
            }`}
          >
            <Banknote className="h-4 w-4" />
          </div>
          <div className="flex-1">
            <p
              className={`font-body text-sm font-medium ${
                refundMode === 'ACCOUNT' ? 'text-espresso' : 'text-espresso/80'
              }`}
            >
              Refund to Account
            </p>
            <p className="font-body text-xs text-mist-ink mt-0.5">
              Send the full refund to one cash, bank or payment gateway account.
            </p>
          </div>
          <div
            className={`w-4 h-4 rounded-full border-2 mt-1 flex items-center justify-center ${
              refundMode === 'ACCOUNT' ? 'border-terracotta' : 'border-mist'
            }`}
          >
            {refundMode === 'ACCOUNT' && <div className="w-2 h-2 rounded-full bg-terracotta" />}
          </div>
        </button>

        {refundMode === 'ACCOUNT' && (
          <div className="ml-11 space-y-2 rounded-lg border border-mist/40 bg-linen/30 p-3">
            <div>
              <Label htmlFor="pos-refund-account" className="font-body text-xs text-espresso">
                Refund Account
              </Label>
              <Select
                value={selectedAccount?.id ?? ''}
                onValueChange={(accountId) => {
                  const next = accounts.find((account) => account.id === accountId);
                  onChange({
                    refundAccountId: accountId,
                    ...(next?.type === 'CASH' ? { cardReversalReference: '' } : {}),
                  });
                }}
                disabled={accountsLoading || accounts.length === 0}
              >
                <SelectTrigger id="pos-refund-account" className="mt-1 w-full">
                  <SelectValue
                    placeholder={accountsLoading ? 'Loading accounts…' : 'Select refund account'}
                  />
                </SelectTrigger>
                <SelectContent>
                  {accounts.map((account) => (
                    <SelectItem key={account.id} value={account.id}>
                      {account.name} · {ACCOUNT_TYPE_LABELS[account.type] ?? account.type}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            {!accountsLoading && accounts.length === 0 && (
              <p className="font-body text-[11px] text-[#9B2226]">
                No active cash, bank or payment gateway account is available for refunds.
              </p>
            )}
            {selectedAccount && !isCashAccount && (
              <div>
                <Label
                  htmlFor="pos-refund-reference"
                  className="font-body text-xs text-espresso"
                >
                  Bank / Gateway Reference{' '}
                  <span className="font-normal text-mist-ink">(optional)</span>
                </Label>
                <Input
                  id="pos-refund-reference"
                  value={cardReversalReference}
                  onChange={(e) => onChange({ cardReversalReference: e.target.value })}
                  maxLength={50}
                  placeholder="Bank transfer / transaction reference"
                  className="mt-1 font-mono text-sm"
                />
              </div>
            )}
            <p className="font-body text-[11px] text-mist-ink">
              Works for cash, bank transfer, gateway and split-paid sales. The ledger credit goes
              to the selected account only.
            </p>
          </div>
        )}

        <button
          type="button"
          onClick={() => onChange({ refundMode: 'EXCHANGE' })}
          className={`w-full flex items-start gap-3 p-3 rounded-lg border transition-colors text-left ${
            refundMode === 'EXCHANGE'
              ? 'border-terracotta bg-terracotta/5'
              : 'border-mist/30 bg-white hover:bg-linen/50'
          }`}
        >
          <div
            className={`flex items-center justify-center w-8 h-8 rounded-full mt-0.5 ${
              refundMode === 'EXCHANGE' ? 'bg-terracotta text-white' : 'bg-mist/20 text-mist-ink'
            }`}
          >
            <ArrowLeftRight className="h-4 w-4" />
          </div>
          <div className="flex-1">
            <p
              className={`font-body text-sm font-medium ${
                refundMode === 'EXCHANGE' ? 'text-espresso' : 'text-espresso/80'
              }`}
            >
              Exchange (Same Item)
            </p>
            <p className="font-body text-xs text-mist-ink mt-0.5">
              Exchange credit is applied to the POS cart and saved for the linked customer in New
              Sale.
            </p>
          </div>
          <div
            className={`w-4 h-4 rounded-full border-2 mt-1 flex items-center justify-center ${
              refundMode === 'EXCHANGE' ? 'border-terracotta' : 'border-mist'
            }`}
          >
            {refundMode === 'EXCHANGE' && <div className="w-2 h-2 rounded-full bg-terracotta" />}
          </div>
        </button>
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

      {refundMode === 'ACCOUNT' && (
        <div className="flex items-center gap-2 text-[11px] text-mist-ink">
          <Wallet className="h-3.5 w-3.5" />
          <span>Restock choice is in the previous step.</span>
        </div>
      )}
    </div>
  );
}
