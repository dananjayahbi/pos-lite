'use client';

import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Loader2 } from 'lucide-react';

import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';

import { PODiscountField } from './PODiscountField';
import { POOrderDateField } from './POOrderDateField';
import {
  POPaymentMethodFields,
  resolveStoredPaymentSelection,
  useAvailablePaymentMethods,
} from './POPaymentMethodFields';
import { POPaymentTermsField } from './POPaymentTermsField';
import { POReferenceField } from './POReferenceField';
import {
  paymentTermFromDays,
  resolvePaymentTerm,
  type PaymentTermValue,
} from './paymentTerms';
import { updatePurchaseOrder } from './poApi';
import { isPurchaseOrderFinanciallyLocked } from '@/lib/services/purchaseOrderPermissions.core';
import { pinDayToNoonIso, poDeliveryDateError } from './poDates';
import { poQueryKeys } from './poQueryKeys';
import type { PODiscountType, PurchaseOrderDetail } from './poTypes';

/**
 * Amend an existing purchase order.
 *
 * Scope is deliberate: the reference, dates, terms, discount and payment
 * account are editable at ANY status because a manager routinely needs to
 * correct them after the goods arrive. Line items are only offered while
 * nothing has been received — receiving has already moved stock and written
 * batch records, so the line set is frozen from then on (enforced server-side
 * too). Prices and quantities of already-received goods go through stock
 * adjustment or a new PO, never a silent edit.
 */
interface POEditDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  purchaseOrder: Pick<
    PurchaseOrderDetail,
    | 'id'
    | 'referenceNo'
    | 'orderDate'
    | 'expectedDeliveryDate'
    | 'discountType'
    | 'discountValue'
    | 'paymentTermDays'
    | 'paymentMethodOptionId'
    | 'paymentAccountId'
    | 'linesEditable'
    | 'paidTotal'
  >;
}

/** Local `yyyy-mm-dd` from an ISO timestamp (the day the operator originally chose). */
function toDayInput(iso: string | null | undefined): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const offsetMs = date.getTimezoneOffset() * 60_000;
  return new Date(date.getTime() - offsetMs).toISOString().slice(0, 10);
}

export function POEditDialog({ open, onOpenChange, purchaseOrder }: POEditDialogProps) {
  const queryClient = useQueryClient();

  const [referenceNo, setReferenceNo] = useState(purchaseOrder.referenceNo);
  const [orderDate, setOrderDate] = useState(toDayInput(purchaseOrder.orderDate));
  const [expectedDelivery, setExpectedDelivery] = useState(
    toDayInput(purchaseOrder.expectedDeliveryDate),
  );
  const [termDays, setTermDays] = useState<PaymentTermValue>(
    paymentTermFromDays(purchaseOrder.paymentTermDays),
  );
  const [discountType, setDiscountType] = useState<PODiscountType | null>(
    purchaseOrder.discountType,
  );
  const [discountValue, setDiscountValue] = useState(
    Number(purchaseOrder.discountValue) > 0 ? String(purchaseOrder.discountValue) : '',
  );
  const [paymentMethodOptionId, setPaymentMethodOptionId] = useState<string | null>(
    purchaseOrder.paymentMethodOptionId ?? null,
  );
  const [paymentAccountId, setPaymentAccountId] = useState<string | null>(
    purchaseOrder.paymentAccountId,
  );
  const {
    data: paymentMethods = [],
    isLoading: paymentMethodsLoading,
    isError: paymentMethodsError,
  } = useAvailablePaymentMethods();
  const paymentSelection = resolveStoredPaymentSelection(
    paymentMethods,
    paymentMethodOptionId,
    paymentAccountId,
  );

  const termResolution = resolvePaymentTerm(termDays);

  const mutation = useMutation({
    mutationFn: () => {
      const parsedDiscount = Number.parseFloat(discountValue);
      if (!termResolution.ok) {
        throw new Error(termResolution.error);
      }

      return updatePurchaseOrder(purchaseOrder.id, {
        referenceNo: referenceNo.trim(),
        ...(orderDate ? { orderDate: pinDayToNoonIso(orderDate) } : {}),
        expectedDeliveryDate: expectedDelivery
          ? (pinDayToNoonIso(expectedDelivery) ?? null)
          : null,
        discountType,
        discountValue: Number.isFinite(parsedDiscount) && parsedDiscount > 0 ? parsedDiscount : 0,
        paymentTermDays: termResolution.days,
        paymentMethodOptionId: paymentSelection.method?.id ?? null,
        paymentAccountId: paymentSelection.account?.id ?? null,
      });
    },
    onSuccess: () => {
      // The detail query is keyed under the SINGULAR root (`['purchase-order', id]`,
      // shared with the receiving page), while `all` is the plural list root.
      // Invalidating only `all` left the detail page showing stale values after a
      // save, so both roots are invalidated here.
      void queryClient.invalidateQueries({ queryKey: poQueryKeys.all });
      void queryClient.invalidateQueries({ queryKey: poQueryKeys.details() });
      onOpenChange(false);
    },
  });

  const referenceError =
    referenceNo.trim().length < 3 ? 'Reference must be at least 3 characters' : undefined;
  // ARGUS #233: delivery cannot precede the order date.
  const deliveryError = poDeliveryDateError(orderDate, expectedDelivery) ?? undefined;

  // Once money is applied the financial fields are frozen (ARGUS #226). The
  // reference and dates remain editable for corrections.
  const financialLocked = isPurchaseOrderFinanciallyLocked(purchaseOrder.paidTotal ?? 0);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Edit Purchase Order</DialogTitle>
          <DialogDescription>
            Correct the reference, dates, terms, discount or payment account.
            {purchaseOrder.linesEditable === false
              ? ' Lines are locked because goods have already been received.'
              : ''}
            {financialLocked
              ? ' Financial fields are locked because money has already been applied - record a refund or adjustment instead.'
              : ''}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-5">
          <POReferenceField
            value={referenceNo}
            onChange={setReferenceNo}
            {...(referenceError ? { error: referenceError } : {})}
          />

          <POOrderDateField value={orderDate} onChange={setOrderDate} />

          <div>
            <Label htmlFor="po-edit-expected" className="mb-1.5 block text-xs font-semibold">
              Expected delivery date
            </Label>
            <input
              id="po-edit-expected"
              type="date"
              min={orderDate || undefined}
              value={expectedDelivery}
              onChange={(event) => setExpectedDelivery(event.target.value)}
              className="border-mist bg-pearl text-espresso focus-visible:ring-espresso/30 h-9 w-full rounded-lg border px-3 text-sm focus-visible:ring-2 focus-visible:outline-none"
            />
            {deliveryError ? (
              <p className="mt-1 text-xs text-red-600">{deliveryError}</p>
            ) : null}
          </div>

          <POPaymentTermsField
            value={termDays}
            onChange={setTermDays}
            orderDate={orderDate}
            disabled={financialLocked}
          />

          <PODiscountField
            type={discountType}
            value={discountValue}
            onTypeChange={setDiscountType}
            onValueChange={setDiscountValue}
            disabled={financialLocked}
          />

          <POPaymentMethodFields
            methods={paymentMethods}
            method={paymentSelection.method}
            account={paymentSelection.account}
            onMethodChange={(nextMethodId) => {
              setPaymentMethodOptionId(nextMethodId);
              setPaymentAccountId(null);
            }}
            onAccountChange={setPaymentAccountId}
            disabled={financialLocked}
            isLoading={paymentMethodsLoading}
          />
          {paymentMethodsError ? (
            <p className="text-xs text-red-600" role="alert">
              Payment methods could not be loaded. Close the dialog and try again.
            </p>
          ) : null}

          {mutation.isError ? (
            <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
              {mutation.error instanceof Error ? mutation.error.message : 'Could not save changes'}
            </p>
          ) : null}
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={mutation.isPending}>
            Cancel
          </Button>
          <Button
            onClick={() => mutation.mutate()}
            disabled={
              mutation.isPending ||
              paymentMethodsLoading ||
              Boolean(referenceError) ||
              Boolean(deliveryError) ||
              !termResolution.ok
            }
          >
            {mutation.isPending ? (
              <>
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                Saving…
              </>
            ) : (
              'Save Changes'
            )}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
