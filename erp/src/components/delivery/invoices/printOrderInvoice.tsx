'use client';

import type { ReactNode } from 'react';
import { renderPrintOverlay } from '@/lib/print-overlay';
import { OrderInvoice } from './OrderInvoice';
import type { OrderInvoiceData } from '@/types/order-invoice';

/**
 * A4 portrait print rules. Injected with the invoice content so the invoice is
 * always printed on A4 regardless of the browser's default paper size. The
 * overlay keeps its own 8 px screen padding, so the printable content is
 * 180 mm — comfortably inside A4's 190 mm printable width after 10 mm margins.
 */
const INVOICE_PRINT_STYLES = `
@media print {
  @page { size: A4 portrait; margin: 10mm; }
  /* The app's pearl page background must not print: it was the large beige
     block below the invoice in the old design. */
  html, body { background: #ffffff !important; }
  .shipping-label-print-root { background: #ffffff !important; }
  .invoice-a4 {
    width: 180mm !important;
    max-width: 180mm !important;
    padding: 0 !important;
    background: #ffffff !important;
    box-shadow: none !important;
    break-after: page;
    page-break-after: always;
  }
  .invoice-a4:last-child { break-after: auto; page-break-after: auto; }
}`;

function InvoicePrintFrame({ children }: { children: ReactNode }) {
  return (
    <>
      <style>{INVOICE_PRINT_STYLES}</style>
      {children}
    </>
  );
}

/** Fetch the assembled invoice payload for a delivery. */
export async function fetchOrderInvoice(deliveryId: string): Promise<OrderInvoiceData> {
  const res = await fetch(`/api/store/deliveries/${deliveryId}/invoice`, {
    headers: { Accept: 'application/json' },
  });
  const json = await res.json();
  if (!res.ok || !json.success) {
    throw new Error(json.error?.message ?? 'Failed to load order invoice');
  }
  return json.data as OrderInvoiceData;
}

/** Fetch the assembled invoice payload for a POS/ERP sale. */
export async function fetchSaleInvoice(saleId: string): Promise<OrderInvoiceData> {
  const res = await fetch(`/api/store/sales/${saleId}/invoice`, {
    headers: { Accept: 'application/json' },
  });
  const json = await res.json();
  if (!res.ok || !json.success) {
    throw new Error(json.error?.message ?? 'Failed to load sale invoice');
  }
  return json.data as OrderInvoiceData;
}

function renderInvoiceOverlay(data: OrderInvoiceData): void {
  renderPrintOverlay(
    <InvoicePrintFrame>
      <OrderInvoice data={data} />
    </InvoicePrintFrame>,
  );
}

/**
 * Renders a single order's invoice into the print overlay and triggers the
 * print dialog. Used from order/delivery detail and row-level actions.
 */
export async function printOrderInvoice(deliveryId: string): Promise<void> {
  const data = await fetchOrderInvoice(deliveryId);
  renderInvoiceOverlay(data);
}

/** Print the A4 invoice for a sale row from the Sales page. */
export async function printSaleInvoice(saleId: string): Promise<void> {
  const data = await fetchSaleInvoice(saleId);
  renderInvoiceOverlay(data);
}

/**
 * Fetches invoice payloads for multiple deliveries and stacks them in a single
 * print overlay (one invoice per order), so a whole batch can be printed in one
 * dialog. Rejects if any fetch fails.
 */
export async function printOrderInvoices(deliveryIds: string[]): Promise<void> {
  if (deliveryIds.length === 0) return;
  const results = await Promise.all(deliveryIds.map((id) => fetchOrderInvoice(id)));
  renderPrintOverlay(
    <InvoicePrintFrame>
      <div>
        {results.map((data) => (
          <OrderInvoice key={data.orderRef} data={data} />
        ))}
      </div>
    </InvoicePrintFrame>,
  );
}
