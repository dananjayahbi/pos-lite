import 'server-only';

import Decimal from 'decimal.js';

import { OrderPaymentMethod, OrderPaymentStatus, PaymentEntrySource } from '@/generated/prisma/client';
import { prisma } from '@/lib/prisma';
import { setSentryTenantContext } from '@/lib/sentry/context';
import { getBaseUrl, getWebsiteBaseUrl } from '@/lib/utils/url';
import { mapOrderPayhereStatus } from '@/lib/payments/payhere-status';
import { postLedgerEntries } from '@/lib/services/paymentAccount.service';
import { resolveAccountForType } from '@/lib/services/saleAccounts';
import {
  buildPayhereRedirect,
  splitFullName,
  type PayhereRedirectPayload,
} from '@/lib/payments/payhere-payload';

/**
 * Order-payment service — owns the PayHere integration for customer (website)
 * orders. Keeps the gateway payload and payment-status handling out of the
 * route handlers so checkout logic stays thin and reusable.
 *
 * The customer "order" is modeled as a `Delivery` (source = WEBSITE_CHECKOUT);
 * we reuse that record's id as the PayHere `order_id` so the IPN webhook can
 * resolve the order directly.
 *
 * The `Delivery` is the single source of truth for a customer payment: the
 * storefront never trusts a query string, it re-reads the status from here
 * after PayHere sends the browser back.
 */

/** What the service needs from a `Delivery` row to build a payment. */
interface OrderLike {
  id: string;
  codAmount: { toString(): string } | number | string;
  orderRef: string;
  tenantId: string;
  shippingFee?: { toString(): string } | number | string | null;
  itemCount?: number;
  lines?: {
    productNameSnapshot: string;
    skuSnapshot: string | null;
    quantity: number;
    unitPrice: { toString(): string } | number | string;
  }[];
  address?: {
    fullName: string;
    phone: string;
    phone2: string | null;
    email: string | null;
    addressLine1: string;
    addressLine2: string | null;
    cityName: string;
  } | null;
}

interface TenantLike {
  id: string;
  slug: string;
  name: string;
}

/**
 * The amount actually payable: goods + delivery fee. The checkout form quotes
 * the same figure, but this is the authoritative computation (server-side, from
 * stored values) so the amount in the hash always matches the order.
 */
export function computeOrderPayableTotal(order: OrderLike): string {
  const goods = Number.parseFloat(String(order.codAmount ?? 0));
  const shipping = Number.parseFloat(String(order.shippingFee ?? 0));
  const goodsValue = Number.isFinite(goods) ? goods : 0;
  const shippingValue = Number.isFinite(shipping) ? shipping : 0;
  return (goodsValue + shippingValue).toFixed(2);
}

/**
 * Build the absolute storefront URL that lands on the confirmation page.
 *
 * PayHere's `return_url`/`cancel_url` send the customer's BROWSER there, so
 * they must target the website origin (`WEBSITE_URL`), not the ERP.
 */
export function buildOrderReturnUrl(
  tenantSlug: string,
  orderRef: string,
  outcome: 'return' | 'cancel',
): string {
  const base = getWebsiteBaseUrl();
  const slug = encodeURIComponent(tenantSlug);
  const ref = encodeURIComponent(orderRef);
  // Both outcomes land on the same route, which re-reads the real status from
  // the ERP. PayHere passes NO status data to return_url, so the route must
  // never depend on the query string for the outcome.
  return outcome === 'return'
    ? `${base}/${slug}/checkout/return?order=${ref}`
    : `${base}/${slug}/checkout/return?order=${ref}&cancelled=1`;
}

/**
 * Build the PayHere checkout payload for a customer order.
 *
 * Returns `null` when the gateway is not configured (no merchant id/secret) —
 * the caller decides whether to fall back to COD or surface an error, rather
 * than shipping a hash-less payload the gateway would reject with
 * "Unauthorized Payment Request".
 */
export function buildOrderPayherePayload(
  order: OrderLike,
  tenant: TenantLike,
  customer: {
    fullName: string;
    email: string;
    phone: string;
    address: string;
    city: string;
  },
): PayhereRedirectPayload | null {
  const merchantSecret = process.env.PAYHERE_MERCHANT_SECRET;
  if (!merchantSecret || merchantSecret.trim() === '') return null;

  const amount = computeOrderPayableTotal(order);
  const baseUrl = getBaseUrl();
  const { firstName, lastName } = splitFullName(customer.fullName);

  return buildPayhereRedirect(
    {
      orderId: order.id,
      items: `Order ${order.orderRef}`,
      amount,
      currency: 'LKR',
      customer: {
        firstName,
        lastName,
        email: customer.email,
        phone: customer.phone,
        address: customer.address,
        city: customer.city,
      },
      delivery: {
        address: customer.address,
        city: customer.city,
        country: 'Sri Lanka',
      },
      returnUrl: buildOrderReturnUrl(tenant.slug, order.orderRef, 'return'),
      cancelUrl: buildOrderReturnUrl(tenant.slug, order.orderRef, 'cancel'),
      // PayHere's servers cannot reach localhost — in local development this
      // must be a public tunnel URL (see PAYHERE-INTEGRATION.md §5.3).
      notifyUrl: `${baseUrl}/api/webhooks/payhere`,
      ...(order.lines && order.lines.length > 0
        ? {
            lines: order.lines.slice(0, 20).map((line) => ({
              name: line.productNameSnapshot,
              amount: String(line.unitPrice),
              quantity: line.quantity,
              ...(line.skuSnapshot ? { number: line.skuSnapshot } : {}),
            })),
          }
        : {}),
      custom: {
        custom1: tenant.id,
        // Discriminator: routes the IPN to the order path instead of billing.
        custom2: `order:${order.id}`,
      },
    },
    merchantSecret,
  );
}

/** PayHere IPN details worth keeping on the order. */
export interface OrderPaymentIpnDetails {
  /** `payment_id` — PayHere's unique payment reference. */
  paymentId?: string | null;
  /** `method` — the method the customer actually used (VISA/GENIE/EZCASH/…). */
  method?: string | null;
  /** `status_message` — logged only, never shown raw to the customer. */
  statusMessage?: string | null;
  /** `payhere_amount` — the gross amount the gateway collected. */
  amount?: string | number | null;
}

/**
 * Post settled website card money into the tenant's gateway account, net of
 * the configured gateway fee.
 *
 * Called after the payment-status transaction so a missing gateway account can
 * never roll back a payment PayHere has already taken. The returned failure
 * reason is written to the order timeline for the operator.
 */
async function postGatewayPayment(
  delivery: { id: string; tenantId: string; orderRef: string },
  grossAmount: Decimal,
): Promise<{ posted: boolean; reason?: string }> {
  if (grossAmount.lessThanOrEqualTo(0)) return { posted: false, reason: 'Zero amount' };

  const already = await prisma.paymentAccountEntry.count({
    where: {
      tenantId: delivery.tenantId,
      source: PaymentEntrySource.PAYHERE_ORDER_PAYMENT,
      sourceId: delivery.id,
    },
  });
  if (already > 0) return { posted: true };

  try {
    const accountId = await resolveAccountForType({
      tenantId: delivery.tenantId,
      expectedType: 'PAYMENT_GATEWAY',
      label: 'card gateway',
    });

    await prisma.$transaction(async (tx) => {
      const account = await tx.paymentAccount.findFirst({
        where: { id: accountId, tenantId: delivery.tenantId },
        select: { name: true, feePercent: true },
      });
      if (!account) throw new Error('Gateway account disappeared');

      const feePercent = new Decimal(account.feePercent.toString());
      const fee = grossAmount
        .mul(feePercent)
        .div(100)
        .toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
      const net = grossAmount.minus(fee).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);

      const lines: Array<{
        accountId: string;
        source: PaymentEntrySource;
        sourceId: string;
        description: string;
        debit?: number;
        credit?: number;
      }> = [
        {
          accountId,
          source: PaymentEntrySource.PAYHERE_ORDER_PAYMENT,
          sourceId: delivery.id,
          description: `PayHere ${delivery.orderRef} (gross ${grossAmount.toFixed(2)})`,
          debit: grossAmount.toNumber(),
        },
      ];
      if (fee.greaterThan(0)) {
        lines.push({
          accountId,
          source: PaymentEntrySource.PAYHERE_ORDER_PAYMENT,
          sourceId: delivery.id,
          description: `PayHere fee ${feePercent.toFixed(2)}% on ${delivery.orderRef} (net ${net.toFixed(2)})`,
          credit: fee.toNumber(),
        });
      }
      await postLedgerEntries(tx, delivery.tenantId, 'SYSTEM', lines);
    });

    return { posted: true };
  } catch (error) {
    return {
      posted: false,
      reason: error instanceof Error ? error.message : 'Unknown payment-account error',
    };
  }
}

/**
 * Apply a PayHere status code to a customer order (Delivery). Idempotent:
 * a settled order is never downgraded, and a repeated IPN is a no-op. Writes a
 * `DeliveryEvent` so the status change is visible in the ERP order timeline.
 */
export async function processOrderPaymentStatus(
  deliveryId: string,
  statusCode: number,
  details: OrderPaymentIpnDetails = {},
): Promise<{ updated: boolean; status: OrderPaymentStatus }> {
  const delivery = await prisma.delivery.findUnique({
    where: { id: deliveryId },
    select: {
      id: true,
      tenantId: true,
      orderRef: true,
      codAmount: true,
      shippingFee: true,
      paymentMethod: true,
      paymentStatus: true,
    },
  });

  if (!delivery) return { updated: false, status: OrderPaymentStatus.PENDING };

  setSentryTenantContext({ tenantId: delivery.tenantId });

  // COD orders are settled on delivery, not by the gateway — ignore IPNs.
  if (delivery.paymentMethod === OrderPaymentMethod.COD) {
    return { updated: false, status: delivery.paymentStatus };
  }

  const nextStatus = mapOrderPayhereStatus(statusCode);
  if (nextStatus === delivery.paymentStatus) {
    return { updated: false, status: delivery.paymentStatus };
  }

  // Never downgrade an order that has already been paid.
  if (
    delivery.paymentStatus === OrderPaymentStatus.PAID &&
    nextStatus !== OrderPaymentStatus.REFUNDED
  ) {
    return { updated: false, status: delivery.paymentStatus };
  }

  const gatewayRefs = {
    payhereOrderId: deliveryId,
    ...(details.paymentId ? { payherePaymentId: details.paymentId } : {}),
    ...(details.method ? { payhereMethod: details.method } : {}),
  };

  await prisma.$transaction(async (tx) => {
    await tx.delivery.update({
      where: { id: deliveryId },
      // IPN data is only written alongside a real status change, so a retried
      // IPN for an unchanged status cannot churn the row.
      data: { paymentStatus: nextStatus, ...gatewayRefs },
    });
    await tx.deliveryEvent.create({
      data: {
        tenantId: delivery.tenantId,
        deliveryId,
        status: 'PLACED',
        source: 'PAYMENT_GATEWAY',
        remarks:
          `Payment ${nextStatus.toLowerCase()} (status code ${statusCode}` +
          `${details.method ? `, ${details.method}` : ''})`,
        eventAt: new Date(),
      },
    });
  });

  // Settled card money must reach the gateway account, net of the configured
  // fee. Runs after the status flip so PayHere is never told "failed" just
  // because the tenant has no gateway account; the warning below makes that
  // misconfiguration visible on the order instead of silently losing it.
  if (nextStatus === OrderPaymentStatus.PAID) {
    const goods = new Decimal(delivery.codAmount.toString());
    const shipping = new Decimal((delivery.shippingFee ?? 0).toString());
    const gross =
      details.amount !== undefined && details.amount !== null
        ? new Decimal(details.amount.toString())
        : goods.plus(shipping);
    const result = await postGatewayPayment(delivery, gross);
    if (!result.posted) {
      await prisma.deliveryEvent.create({
        data: {
          tenantId: delivery.tenantId,
          deliveryId,
          status: 'PLACED',
          source: 'INTERNAL',
          remarks: `Paid via PayHere but not posted to a payment account: ${result.reason ?? 'unknown reason'}`,
          eventAt: new Date(),
        },
      });
    }
  }

  return { updated: true, status: nextStatus };
}
