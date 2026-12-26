'use client';

import { useQuery } from '@tanstack/react-query';

import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';

import { poQueryKeys } from './poQueryKeys';

export interface PaymentMethodAccountOption {
  id: string;
  name: string;
  type: string;
  accountNumber: string | null;
  isDefault: boolean;
}

export interface PaymentMethodOption {
  id: string;
  code: string;
  name: string;
  behavior: string;
  accounts: PaymentMethodAccountOption[];
}

/**
 * Active supplier-payment methods (OUTBOUND + BOTH) with at least one active
 * account. Card / LankaQR / COD and other inbound-only methods are excluded
 * server-side by the PO-specific options endpoint.
 */
export function useAvailablePaymentMethods() {
  return useQuery<PaymentMethodOption[]>({
    queryKey: poQueryKeys.paymentMethodsAvailable(),
    queryFn: async () => {
      const res = await fetch('/api/store/purchase-orders/payment-method-options');
      if (!res.ok) throw new Error('Failed to load payment methods');
      const json = (await res.json()) as {
        success: boolean;
        data?: { methods?: PaymentMethodOption[] };
        error?: { message?: string };
      };
      if (!json?.success) {
        throw new Error(json?.error?.message ?? 'Failed to load payment methods');
      }
      return (json.data?.methods ?? []).filter((method) => method.accounts.length > 0);
    },
    staleTime: 30_000,
  });
}

/**
 * Resolve the visible method/account from stored ids. When `allowDefault` is
 * true (create form), CASH or the first method and its default account are
 * selected automatically — matching the New Sale payment picker.
 */
/**
 * Resolve stored method/account ids without inventing defaults. Used when
 * editing or paying an existing PO so a legacy PO with no saved selection stays
 * unselected instead of silently switching to Cash.
 */
export function resolveStoredPaymentSelection(
  methods: PaymentMethodOption[],
  methodId: string | null,
  accountId: string | null,
): {
  method: PaymentMethodOption | null;
  account: PaymentMethodAccountOption | null;
  accounts: PaymentMethodAccountOption[];
  selectable: PaymentMethodOption[];
} {
  const selectable = methods.filter((method) => method.accounts.length > 0);
  const method =
    selectable.find((candidate) => candidate.id === methodId) ??
    (accountId
      ? selectable.find((candidate) =>
          candidate.accounts.some((account) => account.id === accountId),
        )
      : undefined) ??
    null;
  const accounts = method?.accounts ?? [];
  const account =
    accounts.find((candidate) => candidate.id === accountId) ??
    (method ? (accounts.find((candidate) => candidate.isDefault) ?? accounts[0] ?? null) : null);
  return { method, account, accounts, selectable };
}

export function resolvePaymentSelection(
  methods: PaymentMethodOption[],
  methodId: string | null,
  accountId: string | null,
  options: { allowDefault?: boolean } = {},
) {
  const allowDefault = options.allowDefault ?? true;
  const selectable = methods.filter((method) => method.accounts.length > 0);
  const method =
    selectable.find((candidate) => candidate.id === methodId) ??
    (allowDefault
      ? (selectable.find((candidate) => candidate.behavior === 'CASH') ?? selectable[0] ?? null)
      : null);
  const accounts = method?.accounts ?? [];
  const account =
    accounts.find((candidate) => candidate.id === accountId) ??
    (allowDefault ? (accounts.find((candidate) => candidate.isDefault) ?? accounts[0] ?? null) : null);
  return { method, account, accounts, selectable };
}

function accountTypeLabel(type: string): string {
  switch (type) {
    case 'CASH':
      return 'Cash';
    case 'CREDIT_CARD':
      return 'Card';
    case 'BANK':
      return 'Bank';
    case 'PAYMENT_GATEWAY':
      return 'Payment Gateway';
    case 'WALLET':
      return 'Wallet';
    case 'COURIER':
      return 'Courier';
    default:
      return type;
  }
}

function formatAccountOption(account: PaymentMethodAccountOption): string {
  const typeLabel = accountTypeLabel(account.type);
  const base =
    account.name.trim().toLowerCase() === typeLabel.toLowerCase()
      ? account.name
      : `${account.name} · ${typeLabel}`;
  return account.isDefault ? `${base} · Default` : base;
}

interface POPaymentMethodFieldsProps {
  methods: PaymentMethodOption[];
  method: PaymentMethodOption | null;
  account: PaymentMethodAccountOption | null;
  onMethodChange: (methodId: string) => void;
  onAccountChange: (accountId: string) => void;
  disabled?: boolean | undefined;
  isLoading?: boolean | undefined;
}

/**
 * Payment Method + Payment Account picker, matching New Sale's payment section:
 * choosing a method filters the account dropdown to accounts assigned to that
 * method. Rendered in the PO Summary card so the terms are visible before save.
 */
export function POPaymentMethodFields({
  methods,
  method,
  account,
  onMethodChange,
  onAccountChange,
  disabled,
  isLoading = false,
}: POPaymentMethodFieldsProps) {
  const selectable = methods.filter((option) => option.accounts.length > 0);
  const accounts = method?.accounts ?? [];

  if (isLoading) {
    return (
      <div className="space-y-1 rounded-lg border border-sand/50 bg-linen/40 p-3">
        <p className="font-body text-xs font-semibold text-espresso">Payment Method</p>
        <p className="font-body text-xs text-mist-ink">Loading payment methods…</p>
      </div>
    );
  }

  if (selectable.length === 0) {
    return (
      <div className="space-y-1 rounded-lg border border-sand/50 bg-linen/40 p-3">
        <p className="font-body text-xs font-semibold text-espresso">Payment Method</p>
        <p className="font-body text-xs text-terracotta">
          No outgoing payment method with an assigned account. Enable Cash or Bank Transfer (or a
          method marked Outgoing / Both) under Payment Accounts → Payment Methods.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-3 rounded-lg border border-sand/50 bg-linen/30 p-3">
      <div className="space-y-1.5">
        <Label htmlFor="po-payment-method" className="font-body text-xs font-semibold text-espresso">
          Payment Method
        </Label>
        <Select
          value={method?.id ?? ''}
          onValueChange={onMethodChange}
          {...(disabled !== undefined ? { disabled } : {})}
        >
          <SelectTrigger id="po-payment-method" className="w-full border-sand bg-white">
            <SelectValue placeholder="Select payment method" />
          </SelectTrigger>
          <SelectContent>
            {selectable.map((option) => (
              <SelectItem key={option.id} value={option.id}>
                {option.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      <div className="space-y-1.5">
        <Label
          htmlFor="po-payment-account"
          className="font-body text-xs font-semibold text-espresso"
        >
          Payment Account
        </Label>
        <Select
          value={account?.id ?? ''}
          onValueChange={onAccountChange}
          disabled={Boolean(disabled) || !method || accounts.length === 0}
        >
          <SelectTrigger id="po-payment-account" className="w-full border-sand bg-white">
            <SelectValue placeholder="Select payment account" />
          </SelectTrigger>
          <SelectContent>
            {accounts.map((option) => (
              <SelectItem key={option.id} value={option.id}>
                {formatAccountOption(option)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {method && accounts.length === 0 ? (
          <p className="font-body text-xs text-terracotta">
            No active account assigned to {method.name}.
          </p>
        ) : null}
      </div>
    </div>
  );
}
