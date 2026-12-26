'use client';

import { useState } from 'react';

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { ACCOUNT_TYPE_LABELS } from './paymentAccountLabels';
import type { PaymentAccount } from './paymentAccountTypes';
import { DialogSubmitRow } from './DialogSubmitRow';
import {
  defaultDirectionForBehavior,
  isAccountTypeAllowedForBehavior,
  PAYMENT_METHOD_ALLOWED_ACCOUNT_LABEL,
  PAYMENT_METHOD_BEHAVIOR_LABELS,
  PAYMENT_METHOD_DIRECTION_LABELS,
  type PaymentMethodDirectionKey,
} from '@/lib/payments/payment-method-rules';

export type PaymentMethodBehavior =
  | 'CASH'
  | 'CARD'
  | 'BANK_TRANSFER'
  | 'LANKAQR'
  | 'DIGITAL_GATEWAY'
  | 'COD';

export interface ManagedPaymentMethodAccount {
  id: string;
  name: string;
  type: PaymentAccount['type'];
  status: PaymentAccount['status'];
  accountNumber: string | null;
  accountIsDefault: boolean;
  isDefault: boolean;
  isSelectable: boolean;
  isPettyCash: boolean;
}

export interface ManagedPaymentMethod {
  id: string;
  code: string;
  name: string;
  behavior: PaymentMethodBehavior;
  direction: PaymentMethodDirectionKey;
  isSystem: boolean;
  isActive: boolean;
  requiresReference: boolean;
  allowSplit: boolean;
  sortOrder: number;
  legacyMethod: 'CASH' | 'CARD' | 'BANK_TRANSFER' | 'LANKAQR' | 'COD';
  usageCount: number;
  accounts: ManagedPaymentMethodAccount[];
}

type CustomBehavior = 'CARD' | 'BANK_TRANSFER' | 'DIGITAL_GATEWAY' | 'COD';

export interface PaymentMethodPayload {
  name: string;
  behavior?: CustomBehavior;
  direction: PaymentMethodDirectionKey;
  isActive: boolean;
  requiresReference: boolean;
  allowSplit: boolean;
  sortOrder: number;
  accounts: Array<{ accountId: string; isDefault: boolean }>;
}

const CUSTOM_BEHAVIORS: CustomBehavior[] = [
  'DIGITAL_GATEWAY',
  'CARD',
  'BANK_TRANSFER',
  'COD',
];

interface PaymentMethodDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  method?: ManagedPaymentMethod | undefined;
  accounts: PaymentAccount[];
  onCreate: (payload: PaymentMethodPayload) => Promise<void>;
  onUpdate: (payload: Partial<PaymentMethodPayload>) => Promise<void>;
}

export function PaymentMethodDialog({
  open,
  onOpenChange,
  method,
  accounts,
  onCreate,
  onUpdate,
}: PaymentMethodDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        {open && (
          <PaymentMethodForm
            {...(method ? { method } : {})}
            accounts={accounts}
            onCreate={onCreate}
            onUpdate={onUpdate}
            onCancel={() => onOpenChange(false)}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

function PaymentMethodForm({
  method,
  accounts,
  onCreate,
  onUpdate,
  onCancel,
}: {
  method?: ManagedPaymentMethod | undefined;
  accounts: PaymentAccount[];
  onCreate: (payload: PaymentMethodPayload) => Promise<void>;
  onUpdate: (payload: Partial<PaymentMethodPayload>) => Promise<void>;
  onCancel: () => void;
}) {
  const isEditing = method !== undefined;
  const [name, setName] = useState(method?.name ?? '');
  const [behavior, setBehavior] = useState<CustomBehavior>(
    method && method.behavior !== 'LANKAQR' && method.behavior !== 'CASH'
      ? method.behavior
      : 'DIGITAL_GATEWAY',
  );
  const [direction, setDirection] = useState<PaymentMethodDirectionKey>(
    method?.direction ?? defaultDirectionForBehavior('DIGITAL_GATEWAY'),
  );
  const [isActive, setIsActive] = useState(method?.isActive ?? true);
  const [requiresReference, setRequiresReference] = useState(
    method?.requiresReference ?? false,
  );
  const [allowSplit, setAllowSplit] = useState(method?.allowSplit ?? true);
  const [sortOrder, setSortOrder] = useState(String(method?.sortOrder ?? 10));
  const [selectedAccountIds, setSelectedAccountIds] = useState<string[]>(
    method?.accounts.filter((a) => a.isSelectable).map((a) => a.id) ?? [],
  );
  const [defaultAccountId, setDefaultAccountId] = useState<string>(
    method?.accounts.find((a) => a.isDefault && a.isSelectable)?.id ??
      method?.accounts.find((a) => a.isSelectable)?.id ??
      '',
  );
  const [error, setError] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);

  const effectiveBehavior: PaymentMethodBehavior = method?.isSystem
    ? method.behavior
    : behavior;
  const assignableAccounts = accounts.filter(
    (account) =>
      !account.pettyCashFundId &&
      isAccountTypeAllowedForBehavior(account.type, effectiveBehavior) &&
      (account.status === 'ACTIVE' || selectedAccountIds.includes(account.id)),
  );
  const selectedAccountIdsEffective = assignableAccounts
    .filter((account) => selectedAccountIds.includes(account.id))
    .map((account) => account.id);
  const selectedAccounts = assignableAccounts.filter((account) =>
    selectedAccountIdsEffective.includes(account.id),
  );
  const effectiveDefaultAccountId = selectedAccountIdsEffective.includes(defaultAccountId)
    ? defaultAccountId
    : (selectedAccountIdsEffective[0] ?? '');

  const trimmedName = name.trim();
  const sortNumber = Number.parseInt(sortOrder, 10);
  const canSubmit =
    trimmedName.length >= 2 &&
    trimmedName.length <= 80 &&
    Number.isFinite(sortNumber) &&
    sortNumber >= 0 &&
    sortNumber <= 999 &&
    !isSubmitting;

  function toggleAccount(accountId: string, checked: boolean) {
    setSelectedAccountIds((prev) => {
      const next = checked ? [...new Set([...prev, accountId])] : prev.filter((id) => id !== accountId);
      if (!checked && defaultAccountId === accountId) {
        setDefaultAccountId(next[0] ?? '');
      } else if (checked && !defaultAccountId) {
        setDefaultAccountId(accountId);
      }
      return next;
    });
  }

  function changeBehavior(next: CustomBehavior) {
    setBehavior(next);
    setDirection(defaultDirectionForBehavior(next));
    const allowedIds = new Set(
      accounts
        .filter(
          (account) =>
            !account.pettyCashFundId &&
            isAccountTypeAllowedForBehavior(account.type, next),
        )
        .map((account) => account.id),
    );
    const filtered = selectedAccountIds.filter((id) => allowedIds.has(id));
    setSelectedAccountIds(filtered);
    setDefaultAccountId(
      filtered.includes(defaultAccountId) ? defaultAccountId : (filtered[0] ?? ''),
    );
  }

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (!canSubmit) return;
    setIsSubmitting(true);
    setError('');
    const selectedDefault = effectiveDefaultAccountId;
    const payload: PaymentMethodPayload = {
      name: trimmedName,
      direction,
      isActive,
      requiresReference,
      allowSplit,
      sortOrder: sortNumber,
      accounts: selectedAccountIdsEffective.map((accountId, index) => ({
        accountId,
        isDefault:
          accountId === selectedDefault ||
          (!selectedDefault && index === 0),
      })),
      ...(!method?.isSystem ? { behavior } : {}),
    };
    try {
      if (isEditing) {
        await onUpdate(payload);
      } else {
        await onCreate(payload);
      }
    } catch (submitError) {
      setError(submitError instanceof Error ? submitError.message : 'Something went wrong');
      setIsSubmitting(false);
    }
  }

  return (
    <>
      <DialogHeader>
        <DialogTitle className="font-display">
          {isEditing ? 'Edit Payment Method' : 'Add Payment Method / Gateway'}
        </DialogTitle>
        <DialogDescription className="font-body text-sm text-mist-ink">
          {isEditing
            ? 'Change availability and compatible accounts. Built-in method names are fixed.'
            : 'Create a custom tender such as KOKO, Helapay or PayHere and assign a compatible account.'}
        </DialogDescription>
      </DialogHeader>

      <form onSubmit={handleSubmit} className="space-y-4">
        <div>
          <Label htmlFor="payment-method-name" className="font-body">
            Name
          </Label>
          <Input
            id="payment-method-name"
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder="e.g. KOKO"
            maxLength={80}
            className="mt-1.5 border-mist"
            disabled={isSubmitting || Boolean(method?.isSystem)}
            readOnly={Boolean(method?.isSystem)}
            autoFocus={!method?.isSystem}
          />
          {method?.isSystem && (
            <p className="text-sand-ink mt-1 font-body text-[11px]">
              Built-in payment method names cannot be changed.
            </p>
          )}
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <Label htmlFor="payment-method-behavior" className="font-body">
              Tender type
            </Label>
            {method?.isSystem ? (
              <div className="border-mist bg-linen/40 mt-1.5 rounded-md border px-3 py-2 font-body text-sm text-espresso">
                {PAYMENT_METHOD_BEHAVIOR_LABELS[method.behavior]}
                <p className="text-sand-ink mt-0.5 text-[11px]">
                  Built-in type - locked for default methods.
                </p>
              </div>
            ) : (
              <Select
                value={behavior}
                onValueChange={(value) => changeBehavior(value as CustomBehavior)}
                disabled={isSubmitting}
              >
                <SelectTrigger id="payment-method-behavior" className="mt-1.5 w-full border-mist">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {CUSTOM_BEHAVIORS.map((option) => (
                    <SelectItem key={option} value={option}>
                      {PAYMENT_METHOD_BEHAVIOR_LABELS[option]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          </div>
          <div>
            <Label htmlFor="payment-method-sort" className="font-body">
              Display order
            </Label>
            <Input
              id="payment-method-sort"
              type="number"
              min="0"
              max="999"
              step="1"
              value={sortOrder}
              onChange={(event) => setSortOrder(event.target.value)}
              className="mt-1.5 border-mist font-mono"
              disabled={isSubmitting}
            />
          </div>
        </div>

        <div>
          <Label htmlFor="payment-method-direction" className="font-body">
            Payment direction
          </Label>
          <Select
            value={direction}
            onValueChange={(value) => setDirection(value as PaymentMethodDirectionKey)}
            disabled={isSubmitting}
          >
            <SelectTrigger id="payment-method-direction" className="mt-1.5 w-full border-mist">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {(Object.keys(PAYMENT_METHOD_DIRECTION_LABELS) as PaymentMethodDirectionKey[]).map(
                (option) => (
                  <SelectItem key={option} value={option}>
                    {PAYMENT_METHOD_DIRECTION_LABELS[option]}
                  </SelectItem>
                ),
              )}
            </SelectContent>
          </Select>
          <p className="text-sand-ink mt-1 font-body text-[11px]">
            Incoming = customer payments (New Sale / POS). Outgoing = supplier purchase-order
            payments. Both = available in both places.
          </p>
        </div>

        <div className="grid gap-3 sm:grid-cols-3">
          <label className="border-mist flex items-start gap-2 rounded-lg border p-3">
            <Checkbox
              checked={isActive}
              onCheckedChange={(checked) => setIsActive(checked === true)}
              disabled={isSubmitting}
              className="mt-0.5"
            />
            <span>
              <span className="text-espresso block font-body text-sm">Show in New Sale</span>
              <span className="text-sand-ink block font-body text-[11px]">
                Hidden methods stay on old sales only.
              </span>
            </span>
          </label>
          <label className="border-mist flex items-start gap-2 rounded-lg border p-3">
            <Checkbox
              checked={requiresReference}
              onCheckedChange={(checked) => setRequiresReference(checked === true)}
              disabled={isSubmitting}
              className="mt-0.5"
            />
            <span>
              <span className="text-espresso block font-body text-sm">Reference required</span>
              <span className="text-sand-ink block font-body text-[11px]">
                Cashier must enter a transaction reference.
              </span>
            </span>
          </label>
          <label className="border-mist flex items-start gap-2 rounded-lg border p-3">
            <Checkbox
              checked={allowSplit}
              onCheckedChange={(checked) => setAllowSplit(checked === true)}
              disabled={isSubmitting}
              className="mt-0.5"
            />
            <span>
              <span className="text-espresso block font-body text-sm">Allow in split</span>
              <span className="text-sand-ink block font-body text-[11px]">
                Can be one leg of a split payment.
              </span>
            </span>
          </label>
        </div>

        <div>
          <Label className="font-body">Accounts that settle into this method</Label>
          <p className="text-sand-ink mt-0.5 font-body text-[11px]">
            Only active {PAYMENT_METHOD_ALLOWED_ACCOUNT_LABEL[effectiveBehavior]} can be assigned.
            Petty-cash accounts are excluded.
            {effectiveBehavior !== 'COD' && ' Courier COD accounts are reserved for COD methods.'} New Sale shows this method only when at least one active account is selected.
          </p>
          {(effectiveBehavior === 'DIGITAL_GATEWAY' ||
            effectiveBehavior === 'CARD' ||
            effectiveBehavior === 'LANKAQR') && (
            <p className="text-sand-ink mt-1 font-body text-[11px]">
              A bank account can be linked here and to Bank Transfer too. Both methods then share
              that account balance; use a separate Payment Gateway or Credit Card account if you
              need the settlements tracked on their own.
            </p>
          )}
          <div className="border-mist mt-2 max-h-48 space-y-1.5 overflow-y-auto rounded-lg border p-2">
            {assignableAccounts.length === 0 ? (
              <p className="text-mist-ink p-2 font-body text-xs">
                No compatible active {PAYMENT_METHOD_ALLOWED_ACCOUNT_LABEL[effectiveBehavior]} are
                available. Add one in the Accounts tab first, then return here to assign it.
              </p>
            ) : (
              assignableAccounts.map((account) => {
                const checked = selectedAccountIds.includes(account.id);
                return (
                  <label
                    key={account.id}
                    className={`flex items-start gap-2 rounded-md border px-2.5 py-2 ${
                      checked ? 'border-terracotta/50 bg-linen/40' : 'border-mist bg-white'
                    }`}
                  >
                    <Checkbox
                      checked={checked}
                      onCheckedChange={(value) => toggleAccount(account.id, value === true)}
                      disabled={isSubmitting || account.status !== 'ACTIVE'}
                      className="mt-0.5"
                    />
                    <span className="min-w-0 flex-1">
                      <span className="text-espresso flex flex-wrap items-center gap-1.5 font-body text-sm">
                        {account.name}
                        <span className="text-sand-ink rounded bg-mist/40 px-1.5 py-0.5 text-[10px]">
                          {ACCOUNT_TYPE_LABELS[account.type]}
                        </span>
                        {account.status !== 'ACTIVE' && (
                          <span className="text-terracotta text-[10px]">Closed</span>
                        )}
                      </span>
                      {account.accountNumber && (
                        <span className="text-mist-ink block truncate font-mono text-[11px]">
                          {account.accountNumber}
                        </span>
                      )}
                    </span>
                  </label>
                );
              })
            )}
          </div>
        </div>

        {selectedAccounts.length > 0 && (
          <div>
            <Label htmlFor="payment-method-default-account" className="font-body">
              Default account for this method
            </Label>
            <Select
              value={effectiveDefaultAccountId}
              onValueChange={setDefaultAccountId}
              disabled={isSubmitting}
            >
              <SelectTrigger id="payment-method-default-account" className="mt-1.5 w-full border-mist">
                <SelectValue placeholder="Choose default account" />
              </SelectTrigger>
              <SelectContent>
                {selectedAccounts.map((account) => (
                  <SelectItem key={account.id} value={account.id}>
                    {account.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <p className="text-sand-ink mt-1 font-body text-[11px]">
              Cashiers can still switch to another assigned active account when recording a sale.
            </p>
          </div>
        )}

        {error && <p className="font-body text-sm text-[#9B2226]">{error}</p>}

        <DialogSubmitRow
          submitLabel={isEditing ? 'Save changes' : 'Create method'}
          pendingLabel={isEditing ? 'Saving…' : 'Creating…'}
          isPending={isSubmitting}
          disabled={!canSubmit}
          onCancel={onCancel}
        />
      </form>
    </>
  );
}
