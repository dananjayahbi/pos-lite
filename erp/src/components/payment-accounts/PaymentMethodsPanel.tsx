'use client';

import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Pencil, Plus, RefreshCw, Star, Trash2 } from 'lucide-react';
import { toast } from 'sonner';

import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { ACCOUNT_TYPE_LABELS } from './paymentAccountLabels';
import type { PaymentAccount } from './paymentAccountTypes';
import { getJson, readEnvelope, sendJson } from './paymentAccountApi';
import type { PaymentMethodDirectionKey } from '@/lib/payments/payment-method-rules';
import {
  PaymentMethodDialog,
  type ManagedPaymentMethod,
  type PaymentMethodBehavior,
  type PaymentMethodPayload,
} from './PaymentMethodDialog';

const DIRECTION_BADGE_LABELS: Record<PaymentMethodDirectionKey, string> = {
  INBOUND: 'Incoming only',
  OUTBOUND: 'Outgoing only',
  BOTH: 'Incoming + Outgoing',
};

const BEHAVIOR_LABELS: Record<PaymentMethodBehavior, string> = {
  CASH: 'Cash',
  CARD: 'Card',
  BANK_TRANSFER: 'Bank Transfer',
  LANKAQR: 'LankaQR',
  DIGITAL_GATEWAY: 'Digital Gateway',
  COD: 'COD (Cash on Delivery)',
};

interface PaymentMethodsResponse {
  methods: ManagedPaymentMethod[];
}

interface ActiveDialog {
  kind: 'create' | 'edit';
  method?: ManagedPaymentMethod;
}

export function PaymentMethodsPanel({ accounts }: { accounts: PaymentAccount[] }) {
  const queryClient = useQueryClient();
  const [dialog, setDialog] = useState<ActiveDialog | null>(null);

  const methodsQuery = useQuery<PaymentMethodsResponse>({
    queryKey: ['payment-methods', 'management'],
    queryFn: () => getJson<PaymentMethodsResponse>('/api/store/payment-methods'),
  });
  const methods = methodsQuery.data?.methods ?? [];

  const invalidate = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['payment-methods'] }),
      queryClient.invalidateQueries({ queryKey: ['payment-account-destinations'] }),
      queryClient.invalidateQueries({ queryKey: ['payment-accounts'] }),
    ]);
  };

  const deleteMutation = useMutation({
    mutationFn: async (method: ManagedPaymentMethod) => {
      const response = await fetch(`/api/store/payment-methods/${method.id}`, {
        method: 'DELETE',
        headers: { accept: 'application/json' },
      });
      return readEnvelope<{ deleted: boolean }>(response);
    },
    onSuccess: async () => {
      await invalidate();
      toast.success('Payment method deleted');
    },
    onError: (error) => {
      toast.error(error instanceof Error ? error.message : 'Failed to delete payment method');
    },
  });

  async function handleCreate(payload: PaymentMethodPayload) {
    const created = await sendJson<ManagedPaymentMethod>(
      '/api/store/payment-methods',
      'POST',
      payload,
    );
    await invalidate();
    toast.success(`Payment method created - ${created.name}`);
    setDialog(null);
  }

  async function handleUpdate(payload: Partial<PaymentMethodPayload>) {
    if (dialog?.kind !== 'edit') return;
    const updated = await sendJson<ManagedPaymentMethod>(
      `/api/store/payment-methods/${dialog.method!.id}`,
      'PATCH',
      payload,
    );
    await invalidate();
    toast.success(`Payment method updated - ${updated.name}`);
    setDialog(null);
  }

  function handleDelete(method: ManagedPaymentMethod) {
    if (
      !window.confirm(
        `Delete "${method.name}"? This cannot be undone. If it has already been used, hide it instead.`,
      )
    ) {
      return;
    }
    deleteMutation.mutate(method);
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="font-display text-espresso text-lg font-semibold">Payment Methods</h2>
          <p className="text-sand-ink font-body mt-0.5 text-sm">
            Default methods (Cash, Card, Bank Transfer, LankaQR, COD) and your own gateways such as
            KOKO or Helapay. Assign accounts and choose whether each method is used for customer
            payments, supplier purchase orders, or both.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            className="border-mist font-body text-espresso"
            onClick={() => void methodsQuery.refetch()}
            disabled={methodsQuery.isFetching}
          >
            <RefreshCw className={`h-4 w-4 ${methodsQuery.isFetching ? 'animate-spin' : ''}`} />
            Refresh
          </Button>
          <Button
            className="bg-espresso font-body text-pearl hover:bg-espresso/90"
            onClick={() => setDialog({ kind: 'create' })}
          >
            <Plus className="h-4 w-4" />
            Add Method / Gateway
          </Button>
        </div>
      </div>

      {methodsQuery.isLoading ? (
        <div className="space-y-2">
          {Array.from({ length: 4 }).map((_, index) => (
            <Skeleton key={index} className="h-24 w-full" />
          ))}
        </div>
      ) : methodsQuery.isError ? (
        <p className="font-body text-sm text-[#9B2226]">
          {methodsQuery.error instanceof Error
            ? methodsQuery.error.message
            : 'Could not load payment methods'}
        </p>
      ) : (
        <div className="space-y-2.5">
          {methods.map((method) => {
            const activeAccounts = method.accounts.filter((account) => account.isSelectable);
            return (
              <div
                key={method.id}
                className={`rounded-xl border p-4 ${
                  method.isActive ? 'border-mist bg-white' : 'border-mist/50 bg-linen/30'
                }`}
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="font-display text-espresso text-base font-semibold">
                        {method.name}
                      </h3>
                      <span className="bg-mist/40 text-sand-ink rounded px-1.5 py-0.5 font-body text-[10px] font-medium">
                        {BEHAVIOR_LABELS[method.behavior]}
                      </span>
                      <span
                        className={`rounded px-1.5 py-0.5 font-body text-[10px] font-medium ${
                          method.isSystem
                            ? 'bg-[#1D4E89]/10 text-[#1D4E89]'
                            : 'bg-terracotta/10 text-terracotta'
                        }`}
                      >
                        {method.isSystem ? 'Default' : 'Custom'}
                      </span>
                      <span
                        className="bg-terracotta/10 text-terracotta rounded px-1.5 py-0.5 font-body text-[10px] font-medium"
                        title="Where this payment method can be selected"
                      >
                        {DIRECTION_BADGE_LABELS[method.direction]}
                      </span>
                      <span
                        className={`rounded px-1.5 py-0.5 font-body text-[10px] font-medium ${
                          method.isActive
                            ? 'bg-[#2D6A4F]/10 text-[#2D6A4F]'
                            : 'bg-mist/50 text-sand-ink'
                        }`}
                      >
                        {!method.isActive
                          ? 'Hidden'
                          : method.direction === 'OUTBOUND'
                            ? 'Shown in Supplier POs'
                            : method.direction === 'BOTH'
                              ? 'Shown in New Sale + Supplier POs'
                              : 'Shown in New Sale'}
                      </span>
                      {method.requiresReference && (
                        <span className="bg-linen text-espresso rounded px-1.5 py-0.5 font-body text-[10px]">
                          Reference required
                        </span>
                      )}
                      {method.allowSplit && (
                        <span className="bg-linen text-espresso rounded px-1.5 py-0.5 font-body text-[10px]">
                          Split allowed
                        </span>
                      )}
                    </div>
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {activeAccounts.length === 0 ? (
                        <span className="font-body text-xs text-[#9B2226]">
                          No active account assigned - this method will not appear in New Sale.
                        </span>
                      ) : (
                        activeAccounts.map((account) => (
                          <span
                            key={account.id}
                            className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 font-body text-[11px] ${
                              account.isDefault
                                ? 'border-terracotta/40 bg-terracotta/5 text-espresso'
                                : 'border-mist bg-pearl text-sand-ink'
                            }`}
                          >
                            {account.isDefault && (
                              <Star className="text-terracotta h-3 w-3 fill-current" />
                            )}
                            {account.name}
                            <span className="text-mist-ink">
                              · {ACCOUNT_TYPE_LABELS[account.type]}
                            </span>
                          </span>
                        ))
                      )}
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    {method.isSystem && method.behavior === 'CASH' ? (
                      <span className="border-mist bg-linen/50 text-sand-ink rounded-md border px-2 py-1 font-body text-[11px]">
                        Fixed to cash drawer
                      </span>
                    ) : (
                      <Button
                        variant="outline"
                        size="sm"
                        className="border-mist font-body text-espresso"
                        onClick={() => setDialog({ kind: 'edit', method })}
                      >
                        <Pencil className="h-3.5 w-3.5" />
                        Edit
                      </Button>
                    )}
                    {!method.isSystem && (
                      <Button
                        variant="outline"
                        size="icon-sm"
                        className="border-mist text-sand-ink hover:text-[#9B2226]"
                        aria-label={`Delete payment method ${method.name}`}
                        disabled={deleteMutation.isPending || method.usageCount > 0}
                        title={
                          method.usageCount > 0
                            ? 'Used in sales or returns - hide it from Edit instead'
                            : 'Delete payment method'
                        }
                        onClick={() => handleDelete(method)}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      <PaymentMethodDialog
        open={dialog !== null}
        onOpenChange={(open) => {
          if (!open) setDialog(null);
        }}
        {...(dialog?.kind === 'edit' && dialog.method ? { method: dialog.method } : {})}
        accounts={accounts}
        onCreate={handleCreate}
        onUpdate={handleUpdate}
      />
    </div>
  );
}
