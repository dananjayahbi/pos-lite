'use client';

import { useState } from 'react';
import Link from 'next/link';
import { Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { formatRupee } from '@/lib/format';
import { formatShortDateTime } from '@/lib/format';
import {
  deliverySourceLabel,
  orderAmountSummary,
  paymentMethodLabel,
  paymentStatusLabel,
} from '@/components/orders/orderAmount';
import { StatusBadge } from './StatusBadge';
import { FailureReasonTag } from './FailureReasonTag';
import { DispatchSheet } from './DispatchSheet';
import { CancelDeliveryDialog } from './CancelDeliveryDialog';
import { canCancelDelivery } from './cancelDelivery';
import { waybillRecipientPrintDecision } from '@/lib/delivery/waybillCompleteness';
import { usePermissions } from '@/hooks/usePermissions';
import { useBulkCreateDelivery } from '@/hooks/orders';
import { PERMISSIONS } from '@/lib/constants/permissions';
import { canPrepareDelivery } from './prepareDelivery';
import type { DeliveryListItem } from '@/types/delivery';

interface DeliveryTableProps {
  deliveries: DeliveryListItem[];
  selectedIds: Set<string>;
  onToggle: (id: string) => void;
  onToggleAll: () => void;
  onPrint: (delivery: DeliveryListItem) => void;
  onPrintInvoice: (delivery: DeliveryListItem) => void;
  /** Delivery whose waybill is currently being prepared. */
  printingWaybillId?: string | null;
  /** Delivery whose invoice is currently being prepared. */
  printingInvoiceId?: string | null;
  /** Any row-level print is running. */
  printBusy?: boolean;
  /** Waybill template is still loading/failed; waybill print must stay disabled. */
  waybillPrintDisabled?: boolean;
}

function formatDate(value?: string | null) {
  return formatShortDateTime(value ?? null);
}

export function DeliveryTable({
  deliveries,
  selectedIds,
  onToggle,
  onToggleAll,
  onPrint,
  onPrintInvoice,
  printingWaybillId = null,
  printingInvoiceId = null,
  printBusy = false,
  waybillPrintDisabled = false,
}: DeliveryTableProps) {
  const { hasPermission } = usePermissions();
  const canDispatch = hasPermission(PERMISSIONS.DELIVERY.dispatchDelivery);
  const canCancel = hasPermission(PERMISSIONS.DELIVERY.cancelDelivery);

  const [dispatchTarget, setDispatchTarget] = useState<DeliveryListItem | null>(null);
  const [cancelTarget, setCancelTarget] = useState<DeliveryListItem | null>(null);
  const [preparingId, setPreparingId] = useState<string | null>(null);
  const prepare = useBulkCreateDelivery();

  const allSelected = deliveries.length > 0 && deliveries.every((d) => selectedIds.has(d.id));

  const handlePrepare = (delivery: DeliveryListItem) => {
    setPreparingId(delivery.id);
    prepare.mutate([delivery.id], { onSettled: () => setPreparingId(null) });
  };

  return (
    <>
      <div className="overflow-x-auto rounded-lg border border-espresso/10">
        <table className="w-full">
          <thead>
            <tr className="border-b border-espresso/10 bg-espresso/5">
              <th className="w-10 px-4 py-3">
                <input
                  type="checkbox"
                  aria-label="Select page"
                  checked={allSelected}
                  onChange={onToggleAll}
                  className="h-4 w-4 accent-espresso"
                />
              </th>
              <th className="px-4 py-3 text-left text-xs font-medium text-espresso/60">Order Ref</th>
              <th className="px-4 py-3 text-left text-xs font-medium text-espresso/60">Customer</th>
              <th className="px-4 py-3 text-left text-xs font-medium text-espresso/60">City</th>
              <th className="px-4 py-3 text-left text-xs font-medium text-espresso/60">Source</th>
              <th className="px-4 py-3 text-left text-xs font-medium text-espresso/60">Items</th>
              <th className="px-4 py-3 text-left text-xs font-medium text-espresso/60">Payment</th>
              <th className="px-4 py-3 text-left text-xs font-medium text-espresso/60">To collect</th>
              <th className="px-4 py-3 text-left text-xs font-medium text-espresso/60">Status</th>
              <th className="px-4 py-3 text-left text-xs font-medium text-espresso/60">Waybill</th>
              <th className="px-4 py-3 text-left text-xs font-medium text-espresso/60">Dispatched At</th>
              <th className="px-4 py-3 text-left text-xs font-medium text-espresso/60">Actions</th>
            </tr>
          </thead>
          <tbody>
            {deliveries.map((d) => {
              const shipment = d.shipments?.[0];
              const waybill = d.waybill ?? shipment?.waybillId;
              const amount = orderAmountSummary(d);
              const isPending = canCancelDelivery(d.status);
              const recipientDecision = waybillRecipientPrintDecision(d.address);
              const waybillBusy = printingWaybillId === d.id;
              const invoiceBusy = printingInvoiceId === d.id;
              return (
                <tr
                  key={d.id}
                  className="border-b border-espresso/5 hover:bg-espresso/5 transition-colors"
                >
                  <td className="px-4 py-3">
                    <input
                      type="checkbox"
                      aria-label={`Select ${d.orderRef}`}
                      checked={selectedIds.has(d.id)}
                      onChange={() => onToggle(d.id)}
                      className="h-4 w-4 accent-espresso"
                    />
                  </td>
                  <td className="px-4 py-3 text-sm font-medium text-espresso">
                    <Link
                      href={`/delivery/${d.id}`}
                      className="hover:text-terracotta hover:underline"
                    >
                      {d.orderRef}
                    </Link>
                  </td>
                  <td className="px-4 py-3 text-sm text-espresso">
                    {d.customer?.name ?? d.address?.fullName ?? '-'}
                  </td>
                  <td className="px-4 py-3 text-sm text-espresso/60">
                    {d.address?.cityName ?? '-'}
                  </td>
                  <td className="px-4 py-3 text-sm text-espresso/60">
                    {deliverySourceLabel(d.source)}
                  </td>
                  <td className="px-4 py-3 text-sm text-espresso/60">{d.itemCount ?? 1}</td>
                  <td className="px-4 py-3 text-sm text-espresso">
                    <p>{paymentMethodLabel(d.paymentMethod)}</p>
                    <p className="text-xs text-espresso/60">
                      {paymentStatusLabel(d.paymentStatus)}
                    </p>
                  </td>
                  <td className="px-4 py-3 text-sm text-espresso">
                    {amount.isPrepaid ? (
                      <p className="font-medium">Prepaid</p>
                    ) : (
                      <>
                        <p>{formatRupee(amount.totalToCollect.toNumber())}</p>
                        <p className="text-xs text-espresso/40">
                          {amount.shippingFee.greaterThan(0)
                            ? `Goods ${formatRupee(amount.goodsAmount.toNumber())} + shipping ${formatRupee(amount.shippingFee.toNumber())}`
                            : 'Goods only'}
                        </p>
                      </>
                    )}
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex flex-col items-start gap-1">
                      <StatusBadge status={d.status} />
                      {d.status === 'FAILED' && <FailureReasonTag reason={d.failureReason} />}
                    </div>
                  </td>
                  <td className="px-4 py-3 text-sm text-espresso/60">
                    {waybill ?? '-'}
                    {!recipientDecision.canPrint && (
                      <p className="mt-0.5 text-xs text-red-600">{recipientDecision.reason}</p>
                    )}
                  </td>
                  <td className="px-4 py-3 text-sm text-espresso/60">
                    {formatDate(d.dispatchedAt)}
                  </td>
                  <td className="whitespace-nowrap px-4 py-3">
                    <div className="flex items-center gap-1.5 whitespace-nowrap">
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => onPrint(d)}
                        disabled={printBusy || waybillPrintDisabled || !recipientDecision.canPrint}
                        aria-busy={waybillBusy}
                        title={
                          waybillPrintDisabled
                            ? 'Waybill printing is disabled'
                            : recipientDecision.reason ?? undefined
                        }
                        data-testid={`order-waybill-${d.id}`}
                      >
                        {waybillBusy ? (
                          <Loader2
                            className="mr-1.5 h-3.5 w-3.5 animate-spin"
                            data-testid="loading-spinner"
                          />
                        ) : null}
                        {waybillBusy ? 'Preparing…' : 'Waybill'}
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => onPrintInvoice(d)}
                        disabled={printBusy}
                        aria-busy={invoiceBusy}
                        data-testid={`order-invoice-${d.id}`}
                      >
                        {invoiceBusy ? (
                          <Loader2
                            className="mr-1.5 h-3.5 w-3.5 animate-spin"
                            data-testid="loading-spinner"
                          />
                        ) : null}
                        {invoiceBusy ? 'Preparing…' : 'Invoice'}
                      </Button>
                      {canDispatch && canPrepareDelivery(d.status) && (
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => handlePrepare(d)}
                          disabled={prepare.isPending || printBusy}
                          aria-busy={preparingId === d.id}
                          data-testid={`delivery-prepare-${d.id}`}
                        >
                          {preparingId === d.id ? (
                            <Loader2
                              className="mr-1.5 h-3.5 w-3.5 animate-spin"
                              data-testid="loading-spinner"
                            />
                          ) : null}
                          {preparingId === d.id ? 'Preparing...' : 'Prepare'}
                        </Button>
                      )}
                      {canDispatch && d.status === 'PENDING_DISPATCH' && (
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => setDispatchTarget(d)}
                          data-testid={`delivery-dispatch-${d.id}`}
                        >
                          Dispatch
                        </Button>
                      )}
                      {canCancel && isPending && (
                        <Button
                          size="sm"
                          variant="ghost"
                          className="text-terracotta"
                          onClick={() => setCancelTarget(d)}
                        >
                          Cancel
                        </Button>
                      )}
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <DispatchSheet
        delivery={dispatchTarget}
        open={!!dispatchTarget}
        onClose={() => setDispatchTarget(null)}
      />

      <CancelDeliveryDialog
        delivery={cancelTarget}
        open={!!cancelTarget}
        onClose={() => setCancelTarget(null)}
      />
    </>
  );
}
