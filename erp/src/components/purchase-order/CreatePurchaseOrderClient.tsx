'use client';

import { useCallback, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Loader2, Save, Send, XCircle } from 'lucide-react';
import { toast } from 'sonner';

import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';

import { pinDayToNoonIso, poDeliveryDateError, todayIso } from './poDates';
import { PODiscountField } from './PODiscountField';
import { POLinesEditor } from './POLinesEditor';
import { POOrderDateField } from './POOrderDateField';
import {
  POPaymentMethodFields,
  resolvePaymentSelection,
  useAvailablePaymentMethods,
} from './POPaymentMethodFields';
import { POPaymentTermsField } from './POPaymentTermsField';
import { POReferenceField } from './POReferenceField';
import { POSummaryPanel } from './POSummaryPanel';
import { POSupplierField } from './POSupplierField';
import {
  DEFAULT_PAYMENT_TERM,
  resolvePaymentTerm,
  type PaymentTermValue,
} from './paymentTerms';
import { isLineDraftIncomplete, type PODiscountType, type POLineDraft } from './poTypes';
import { useNextPOReference } from './useNextPOReference';

/**
 * The purchase-order create form.
 *
 * One local `draft` object rather than react-hook-form: the shape here is small,
 * the only cross-field rule is "at least one line with a variant", and the
 * summary needs raw strings (a half-typed discount must not collapse to 0). The
 * server re-validates everything with `CreatePOSchema`.
 */

interface PODraft {
  supplierId: string;
  referenceNo: string;
  orderDate: string;
  expectedDeliveryDate: string;
  notes: string;
  discountType: PODiscountType | null;
  discountValue: string;
  paymentTermDays: PaymentTermValue;
  paymentMethodId: string | null;
  paymentAccountId: string | null;
  lines: POLineDraft[];
}

type FieldErrors = Record<string, string>;

export function CreatePurchaseOrderClient({
  canApprove,
  canCreateSupplier,
}: {
  canApprove: boolean;
  canCreateSupplier: boolean;
}) {
  const router = useRouter();

  const [draft, setDraft] = useState<PODraft>({
    supplierId: '',
    referenceNo: '',
    orderDate: todayIso(),
    expectedDeliveryDate: todayIso(),
    notes: '',
    discountType: null,
    discountValue: '',
    paymentTermDays: DEFAULT_PAYMENT_TERM,
    paymentMethodId: null,
    paymentAccountId: null,
    lines: [],
  });
  const [errors, setErrors] = useState<FieldErrors>({});
  const [submittingStatus, setSubmittingStatus] = useState<'DRAFT' | 'SENT' | null>(null);

  const suggestedReference = useNextPOReference(draft.orderDate);
  const { data: availablePaymentMethods = [], isLoading: paymentMethodsLoading } =
    useAvailablePaymentMethods();
  const paymentSelection = resolvePaymentSelection(
    availablePaymentMethods,
    draft.paymentMethodId,
    draft.paymentAccountId,
  );
  const selectedPaymentMethodId = paymentSelection.method?.id ?? null;
  const selectedPaymentAccountId = paymentSelection.account?.id ?? null;

  const patch = useCallback((next: Partial<PODraft>) => {
    setDraft((current) => ({ ...current, ...next }));
  }, []);

  const summaryLines = useMemo(
    () =>
      draft.lines.map((line, index) => ({
        label: line.label || `Line ${index + 1}`,
        qty: Number.isFinite(line.orderedQty) ? line.orderedQty : 0,
        unitCost: Number.isFinite(line.expectedCostPrice) ? line.expectedCostPrice : 0,
      })),
    [draft.lines],
  );

  const validate = useCallback((): FieldErrors => {
    const next: FieldErrors = {};

    if (!draft.supplierId) next['supplierId'] = 'Supplier is required';

    if (draft.lines.length === 0) {
      next['lines'] = 'At least one line is required';
    }

    draft.lines.forEach((line, index) => {
      if (line.lineType === 'RAW_MATERIAL') {
        if (!line.rawMaterialId) {
          next[`lines.${index}.rawMaterialId`] = 'Pick a raw material for this line';
        }
        if (!Number.isFinite(line.orderedQty) || line.orderedQty <= 0 || line.orderedQty > 1_000_000_000) {
          next[`lines.${index}.orderedQty`] = 'Quantity must be greater than 0';
        }
      } else {
        if (!line.variantId) next[`lines.${index}.variantId`] = 'Pick a product for this line';
        if (!Number.isFinite(line.orderedQty) || line.orderedQty <= 0) {
          next[`lines.${index}.orderedQty`] = 'Quantity must be greater than 0';
        } else if (line.unitAllowDecimal === false && !Number.isInteger(line.orderedQty)) {
          next[`lines.${index}.orderedQty`] = 'Quantity must be a whole number for this unit';
        }
      }
      if (!Number.isFinite(line.expectedCostPrice) || line.expectedCostPrice < 0) {
        next[`lines.${index}.expectedCostPrice`] = 'Cost price must be 0 or more';
      }
    });

    const reference = draft.referenceNo.trim();
    if (reference && !/^[A-Za-z0-9][A-Za-z0-9/_-]*$/.test(reference)) {
      next['referenceNo'] = 'Use letters, digits, /, _ or - only';
    } else if (reference && (reference.length < 3 || reference.length > 40)) {
      next['referenceNo'] = 'Reference must be 3–40 characters';
    }

    if (!draft.orderDate) next['orderDate'] = 'Order date is required';

    const deliveryError = poDeliveryDateError(
      draft.orderDate,
      draft.expectedDeliveryDate,
    );
    if (deliveryError) next['expectedDeliveryDate'] = deliveryError;

    if (draft.discountType !== null) {
      const raw = draft.discountValue.trim();
      if (raw !== '') {
        const value = Number.parseFloat(raw);
        if (!Number.isFinite(value) || value < 0) {
          next['discountValue'] = 'Enter a discount of 0 or more';
        } else if (draft.discountType === 'PERCENTAGE' && value > 100) {
          next['discountValue'] = 'Percentage cannot exceed 100';
        }
      }
    }

    const paymentTerm = resolvePaymentTerm(draft.paymentTermDays);
    if (!paymentTerm.ok) next['paymentTermDays'] = paymentTerm.error;

    return next;
  }, [draft]);

  const submit = useCallback(
    async (status: 'DRAFT' | 'SENT') => {
      if (status === 'SENT' && !canApprove) {
        toast.error('Sending a purchase order requires approval permission');
        return;
      }
      if (isLineDraftIncomplete(draft.lines[draft.lines.length - 1])) {
        toast.error('Complete or remove the last order line before saving');
        return;
      }
      const found = validate();
      setErrors(found);
      if (Object.keys(found).length > 0) {
        toast.error('Please fix the highlighted fields');
        return;
      }

      setSubmittingStatus(status);
      try {
        const orderDateIso = pinDayToNoonIso(draft.orderDate);
        const deliveryIso = pinDayToNoonIso(draft.expectedDeliveryDate);
        const discountValue = Number.parseFloat(draft.discountValue);
        const reference = draft.referenceNo.trim();
        const paymentTerm = resolvePaymentTerm(draft.paymentTermDays);
        if (!paymentTerm.ok) {
          toast.error(paymentTerm.error);
          return;
        }

        const body: Record<string, unknown> = {
          supplierId: draft.supplierId,
          lines: draft.lines.map((line) =>
            line.lineType === 'RAW_MATERIAL'
              ? {
                  lineType: 'RAW_MATERIAL',
                  rawMaterialId: line.rawMaterialId,
                  orderedQty: line.orderedQty,
                  expectedCostPrice: line.expectedCostPrice,
                }
              : {
                  lineType: 'PRODUCT',
                  variantId: line.variantId,
                  orderedQty: line.orderedQty,
                  expectedCostPrice: line.expectedCostPrice,
                },
          ),
          status,
          paymentTermDays: paymentTerm.days,
        };

        if (reference) body['referenceNo'] = reference;
        if (orderDateIso !== undefined) body['orderDate'] = orderDateIso;
        if (deliveryIso !== undefined) body['expectedDeliveryDate'] = deliveryIso;
        if (draft.notes.trim()) body['notes'] = draft.notes.trim();
        if (draft.discountType !== null) {
          body['discountType'] = draft.discountType;
          body['discountValue'] = Number.isFinite(discountValue) ? discountValue : 0;
        }
        const paymentMethodId = selectedPaymentMethodId ?? draft.paymentMethodId;
        const paymentAccountId = selectedPaymentAccountId ?? draft.paymentAccountId;
        if (paymentMethodId) body['paymentMethodOptionId'] = paymentMethodId;
        if (paymentAccountId) body['paymentAccountId'] = paymentAccountId;

        const response = await fetch('/api/store/purchase-orders', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(body),
        });
        const json = (await response.json()) as {
          success: boolean;
          data?: { id: string; referenceNo: string };
          error?: { message?: string };
        };

        if (!response.ok || !json.success || !json.data) {
          toast.error(json.error?.message ?? 'Failed to create purchase order');
          return;
        }

        toast.success(
          status === 'DRAFT'
            ? `${json.data.referenceNo} saved as draft`
            : `${json.data.referenceNo} created`,
        );
        router.push(`/suppliers/purchase-orders/${json.data.id}`);
      } catch {
        toast.error('Network error - please try again');
      } finally {
        setSubmittingStatus(null);
      }
    },
    [
      canApprove,
      draft,
      router,
      selectedPaymentAccountId,
      selectedPaymentMethodId,
      validate,
    ],
  );

  const busy = submittingStatus !== null;
  const resolvedPaymentTerm = resolvePaymentTerm(draft.paymentTermDays);
  const lastLineIncomplete = isLineDraftIncomplete(draft.lines[draft.lines.length - 1]);

  return (
    <div className="space-y-6 p-6 md:p-8">
      <div>
        <h1 className="font-display text-2xl font-semibold text-espresso">
          New Purchase Order
        </h1>
        <p className="mt-1 text-sm text-sand-ink">
          Record a supplier order, its terms, and the account it will be settled from.
        </p>
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          {/* Order header */}
          <Card>
            <CardHeader>
              <CardTitle>Order Details</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <POSupplierField
                value={draft.supplierId}
                onChange={(supplierId) => {
                  patch({ supplierId });
                  setErrors((current) => {
                    if (!current['supplierId']) return current;
                    const next = { ...current };
                    delete next['supplierId'];
                    return next;
                  });
                }}
                error={errors['supplierId']}
                disabled={busy}
                canCreateSupplier={canCreateSupplier}
              />

              <div className="grid gap-4 sm:grid-cols-2">
                <POReferenceField
                  value={draft.referenceNo}
                  onChange={(referenceNo) => patch({ referenceNo })}
                  suggestedReference={suggestedReference}
                  error={errors['referenceNo']}
                  disabled={busy}
                />
                <POOrderDateField
                  value={draft.orderDate}
                  onChange={(orderDate) => patch({ orderDate })}
                  error={errors['orderDate']}
                  disabled={busy}
                />
              </div>

              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="po-expected-delivery">Expected Delivery Date</Label>
                  <Input
                    id="po-expected-delivery"
                    type="date"
                    min={draft.orderDate || undefined}
                    value={draft.expectedDeliveryDate}
                    onChange={(event) => patch({ expectedDeliveryDate: event.target.value })}
                    disabled={busy}
                  />
                  {errors['expectedDeliveryDate'] ? (
                    <p className="text-xs text-red-600">{errors['expectedDeliveryDate']}</p>
                  ) : null}
                </div>
                <POPaymentTermsField
                  value={draft.paymentTermDays}
                  onChange={(paymentTermDays) => patch({ paymentTermDays })}
                  orderDate={draft.orderDate}
                  {...(busy ? { disabled: true } : {})}
                />
              </div>
            </CardContent>
          </Card>

          {/* Pricing */}
          <Card>
            <CardHeader>
              <CardTitle>Pricing &amp; Settlement</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <PODiscountField
                type={draft.discountType}
                value={draft.discountValue}
                onTypeChange={(discountType) => {
                  patch({ discountType });
                  setErrors((current) => {
                    if (!current['discountValue']) return current;
                    const next = { ...current };
                    delete next['discountValue'];
                    return next;
                  });
                }}
                onValueChange={(discountValue) => {
                  patch({ discountValue });
                  setErrors((current) => {
                    if (!current['discountValue']) return current;
                    const next = { ...current };
                    delete next['discountValue'];
                    return next;
                  });
                }}
                error={errors['discountValue']}
                disabled={busy}
              />
              <div className="space-y-1.5">
                <Label htmlFor="po-notes">Notes</Label>
                <Textarea
                  id="po-notes"
                  value={draft.notes}
                  onChange={(event) => patch({ notes: event.target.value })}
                  placeholder="Delivery instructions, supplier remarks…"
                  maxLength={1000}
                  rows={3}
                  disabled={busy}
                />
              </div>
            </CardContent>
          </Card>

          <POLinesEditor
            lines={draft.lines}
            onChange={(lines) => patch({ lines })}
            errors={errors}
            disabled={busy}
          />
        </div>

        {/* Summary + actions */}
        <div>
          <POSummaryPanel
            lines={summaryLines}
            discountType={draft.discountType}
            discountValue={draft.discountValue}
            orderDate={draft.orderDate}
            paymentTermDays={resolvedPaymentTerm.ok ? resolvedPaymentTerm.days : undefined}
            footer={
              <div className="space-y-3 pt-2">
                <POPaymentMethodFields
                  methods={availablePaymentMethods}
                  method={paymentSelection.method}
                  account={paymentSelection.account}
                  onMethodChange={(paymentMethodId) =>
                    patch({ paymentMethodId, paymentAccountId: null })
                  }
                  onAccountChange={(paymentAccountId) => patch({ paymentAccountId })}
                  disabled={busy}
                  isLoading={paymentMethodsLoading}
                />
                <div className="space-y-2">
                {canApprove ? (
                  <Button
                    type="button"
                    className="w-full"
                    disabled={busy || lastLineIncomplete}
                    title={lastLineIncomplete ? 'Complete or remove the last order line first' : undefined}
                    onClick={() => void submit('SENT')}
                  >
                    {submittingStatus === 'SENT' ? (
                      <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                    ) : (
                      <Send className="mr-2 h-4 w-4" />
                    )}
                    Create Purchase Order
                  </Button>
                ) : null}
                <Button
                  type="button"
                  variant={canApprove ? 'outline' : 'default'}
                  className="w-full"
                  disabled={busy || lastLineIncomplete}
                  title={lastLineIncomplete ? 'Complete or remove the last order line first' : undefined}
                  onClick={() => void submit('DRAFT')}
                >
                  {submittingStatus === 'DRAFT' ? (
                    <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  ) : (
                    <Save className="mr-2 h-4 w-4" />
                  )}
                  Save as Draft
                </Button>
                <Button
                  type="button"
                  variant="destructive"
                  className="w-full"
                  disabled={busy}
                  onClick={() => router.push('/suppliers/purchase-orders')}
                >
                  <XCircle className="mr-2 h-4 w-4" />
                  Cancel PO
                </Button>
                {lastLineIncomplete ? (
                  <p className="pt-1 text-center text-xs text-amber-700">
                    Complete or remove the last order line before saving this purchase order.
                  </p>
                ) : null}
                <p className="pt-1 text-center text-xs text-mist-ink">
                  {canApprove
                    ? 'Drafts stay editable; created orders are marked Sent so goods can be received.'
                    : 'This order will be saved as a draft; a manager with approval permission sends it.'}{' '}
                  Cancel PO discards this unsaved order.
                </p>
                </div>
              </div>
            }
          />
        </div>
      </div>
    </div>
  );
}
