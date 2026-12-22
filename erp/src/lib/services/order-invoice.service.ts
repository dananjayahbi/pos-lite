import 'server-only';

import { prisma } from '@/lib/prisma';
import { getTenantBranding } from '@/lib/tenant-branding';
import { collectableCodAmount } from '@/lib/delivery/cod';
import type { OrderInvoiceData, OrderInvoiceLine, OrderInvoiceSeller } from '@/types/order-invoice';

/** Invoice chrome stays neutral: the waybill design owns the courier palette. */
const INVOICE_ACCENT = '#3A2D28';
const INVOICE_BORDER = '#3A2D28';

export function toNumber(value: unknown): number {
  if (value === null || value === undefined) return 0;
  return typeof value === 'number' ? value : Number((value as { toNumber(): number }).toNumber());
}

/** A minimal sale-line shape as returned by Prisma (Decimal fields). */
export interface InvoiceLineSource {
  sku: string;
  variantDescriptionSnapshot: string;
  productNameSnapshot: string;
  quantity: number;
  unitPrice: { toNumber(): number };
  discountAmount: { toNumber(): number };
  lineTotalAfterDiscount: { toNumber(): number };
}

/** Map Prisma sale lines into plain invoice line items. Pure + testable. */
export function mapInvoiceLines(lines: InvoiceLineSource[]): OrderInvoiceLine[] {
  return lines.map((line) => ({
    sku: line.sku,
    description: line.variantDescriptionSnapshot || line.productNameSnapshot,
    quantity: line.quantity,
    unitPrice: toNumber(line.unitPrice),
    discountAmount: toNumber(line.discountAmount),
    lineTotal: toNumber(line.lineTotalAfterDiscount),
  }));
}

/** Website orders have no Sale; their snapshot lines live on DeliveryLine. */
export interface DeliveryLineSource {
  skuSnapshot: string | null;
  productNameSnapshot: string;
  quantity: number;
  unitPrice: { toNumber(): number };
  lineTotal: { toNumber(): number };
}

export function mapDeliveryInvoiceLines(lines: DeliveryLineSource[]): OrderInvoiceLine[] {
  return lines.map((line) => ({
    sku: line.skuSnapshot ?? '',
    description: line.productNameSnapshot,
    quantity: line.quantity,
    unitPrice: toNumber(line.unitPrice),
    discountAmount: 0,
    lineTotal: toNumber(line.lineTotal),
  }));
}

/**
 * Chooses the invoice's line source: POS sale lines are authoritative, but a
 * linked sale with no lines must not blank the table when the delivery itself
 * has item snapshots.
 */
export function selectInvoiceLines(
  saleLines: OrderInvoiceLine[],
  deliveryLines: OrderInvoiceLine[],
): OrderInvoiceLine[] {
  return saleLines.length > 0 ? saleLines : deliveryLines;
}

/** Map the store profile into the invoice's seller block. Pure + testable. */
export function mapInvoiceSeller(input: {
  name: string;
  settings: unknown;
}): OrderInvoiceSeller {
  const settings =
    typeof input.settings === 'object' && input.settings !== null
      ? (input.settings as Record<string, unknown>)
      : {};
  const text = (value: unknown): string => (typeof value === 'string' ? value.trim() : '');
  return {
    name: input.name.trim(),
    address: text(settings.address),
    phone: text(settings.phoneNumber),
    email: text(settings.email),
  };
}

/**
 * Assemble the printable invoice payload for a delivery (order). Fetches the
 * sale + line items, customer, shipping address, shipping fee and totals, and
 * resolves the tenant's branding from the label template so invoices match the
 * existing shipping-label branding. Throws `DELIVERY_NOT_FOUND` if missing.
 */
export async function getOrderInvoiceData(
  tenantId: string,
  deliveryId: string,
): Promise<OrderInvoiceData> {
  const delivery = await prisma.delivery.findFirst({
    where: { id: deliveryId, tenantId, deletedAt: null },
    include: {
      address: true,
      customer: { select: { name: true, phone: true, email: true } },
      lines: { orderBy: { createdAt: 'asc' as const } },
      sale: {
        include: {
          lines: true,
        },
      },
    },
  });

  if (!delivery) throw new Error('DELIVERY_NOT_FOUND');

  const branding = await getTenantBranding(tenantId);
  const tenantProfile = await prisma.tenant.findUnique({
    where: { id: tenantId },
    select: { settings: true },
  });

  const sale = delivery.sale;
  // POS sales carry the authoritative item lines. Website/manual deliveries
  // carry DeliveryLine snapshots instead. Prefer sale lines, but fall back to
  // delivery lines when the linked sale has no lines (e.g. a zero-value sale),
  // otherwise the invoice table would render empty while the delivery does
  // have items.
  const saleLines = sale ? mapInvoiceLines(sale.lines) : [];
  const deliveryLines = mapDeliveryInvoiceLines(delivery.lines);
  const lines = selectInvoiceLines(saleLines, deliveryLines);
  const lineSubtotal = lines.reduce((total, line) => total + line.lineTotal, 0);
  const shippingFee = delivery.shippingFee != null ? toNumber(delivery.shippingFee) : null;

  return {
    orderRef: delivery.orderRef,
    createdAt: delivery.createdAt.toISOString(),
    brandName: branding.name,
    logoUrl: branding.logoUrl,
    // ARGUS #490: the profile contact details print on the invoice header too,
    // not only on receipts.
    seller: mapInvoiceSeller({ name: branding.name, settings: tenantProfile?.settings }),
    accentColor: INVOICE_ACCENT,
    borderColor: INVOICE_BORDER,
    customer: delivery.customer
      ? {
          name: delivery.customer.name,
          phone: delivery.customer.phone,
          email: delivery.customer.email,
        }
      : null,
    address: delivery.address
      ? {
          fullName: delivery.address.fullName,
          phone: delivery.address.phone,
          addressLine1: delivery.address.addressLine1,
          addressLine2: delivery.address.addressLine2,
          cityName: delivery.address.cityName,
          districtName: delivery.address.districtName,
          postalCode: delivery.address.postalCode,
        }
      : null,
    lines,
    subtotal: sale && saleLines.length > 0 ? toNumber(sale.subtotal) : lineSubtotal || toNumber(delivery.codAmount),
    discountAmount: sale ? toNumber(sale.discountAmount) : 0,
    taxAmount: sale ? toNumber(sale.taxAmount) : 0,
    shippingFee,
    deliveryFee: delivery.deliveryFee != null ? toNumber(delivery.deliveryFee) : null,
    // ARGUS #288: the invoice collects goods + shipping for COD orders, so the
    // displayed COD matches the grand total. Prepaid orders show 0 (the row is
    // hidden by the renderer). Goods-only value stays in `codAmount` for the
    // subtotal fallback below.
    codAmount: collectableCodAmount(delivery).toNumber(),
    // The website total is goods + shipping; a sale already stores its own
    // delivery charge in totalAmount, so only add shipping for website orders.
    totalAmount: sale
      ? toNumber(sale.totalAmount)
      : (lineSubtotal || toNumber(delivery.codAmount)) + (shippingFee ?? 0),
    paymentMethod: delivery.paymentMethod,
    paymentStatus: delivery.paymentStatus,
    paymentDetail: delivery.payhereMethod,
  };
}

/**
 * Assemble the printable A4 invoice payload for a POS/ERP sale directly, so
 * the Sales page can print an invoice even when no Delivery record exists
 * (in-store sale). If the sale has a linked delivery, its shipping address
 * and order reference are reused so the Sales invoice matches the delivery
 * invoice.
 */
export async function getSaleInvoiceData(
  tenantId: string,
  saleId: string,
): Promise<OrderInvoiceData> {
  const sale = await prisma.sale.findFirst({
    where: { id: saleId, tenantId },
    include: {
      lines: { orderBy: { createdAt: 'asc' as const } },
      customer: {
        select: {
          name: true,
          phone: true,
          email: true,
          address: true,
          city: true,
        },
      },
      deliveries: {
        where: { deletedAt: null },
        orderBy: { createdAt: 'desc' as const },
        take: 1,
        include: { address: true },
      },
      paymentMethodOption: { select: { name: true } },
      payments: { select: { method: true, amount: true } },
    },
  });

  if (!sale) throw new Error('Sale not found');

  const branding = await getTenantBranding(tenantId);
  const tenantProfile = await prisma.tenant.findUnique({
    where: { id: tenantId },
    select: { settings: true },
  });

  const delivery = sale.deliveries[0] ?? null;
  const lines = mapInvoiceLines(sale.lines);
  const deliveryCharge =
    Number(sale.deliveryCharge?.toString() ?? 0) > 0 ? toNumber(sale.deliveryCharge) : null;
  const totalAmount = toNumber(sale.totalAmount);
  const codFromPayments = sale.payments
    .filter((payment) => payment.method === 'COD')
    .reduce((sum, payment) => sum + toNumber(payment.amount), 0);
  const codAmount = sale.paymentMethod === 'COD' ? totalAmount : codFromPayments;
  const paymentStatus: OrderInvoiceData['paymentStatus'] =
    sale.status === 'VOIDED'
      ? 'REFUNDED'
      : sale.status === 'COMPLETED' && sale.paymentMethod !== 'COD'
        ? 'PAID'
        : 'PENDING';

  const customer = sale.customer;
  const address = delivery?.address
    ? {
        fullName: delivery.address.fullName,
        phone: delivery.address.phone,
        addressLine1: delivery.address.addressLine1,
        addressLine2: delivery.address.addressLine2,
        cityName: delivery.address.cityName,
        districtName: delivery.address.districtName,
        postalCode: delivery.address.postalCode,
      }
    : customer && (customer.address || customer.city)
      ? {
          fullName: customer.name,
          phone: customer.phone,
          addressLine1: customer.address ?? '',
          addressLine2: null,
          cityName: customer.city ?? null,
          districtName: null,
          postalCode: null,
        }
      : null;

  return {
    orderRef: delivery?.orderRef ?? sale.id.slice(0, 8).toUpperCase(),
    createdAt: (sale.saleDate ?? sale.createdAt).toISOString(),
    brandName: branding.name,
    logoUrl: branding.logoUrl,
    seller: mapInvoiceSeller({ name: branding.name, settings: tenantProfile?.settings }),
    accentColor: INVOICE_ACCENT,
    borderColor: INVOICE_BORDER,
    customer: customer
      ? { name: customer.name, phone: customer.phone, email: customer.email }
      : null,
    address,
    lines,
    subtotal: toNumber(sale.subtotal),
    discountAmount: toNumber(sale.discountAmount),
    taxAmount: toNumber(sale.taxAmount),
    shippingFee: deliveryCharge,
    deliveryFee: deliveryCharge,
    codAmount,
    totalAmount,
    paymentMethod: sale.paymentMethod ?? 'NONE',
    paymentMethodName:
      sale.paymentMethodNameSnapshot?.trim() || sale.paymentMethodOption?.name?.trim() || null,
    paymentStatus,
    paymentDetail: null,
  };
}
