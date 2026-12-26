import 'server-only';

import { Prisma, OrderPaymentMethod, OrderPaymentStatus } from '@/generated/prisma/client';
import type { StockMovementReason } from '@/generated/prisma/client';
import { prisma } from '@/lib/prisma';
import { setSentryTenantContext } from '@/lib/sentry/context';
import { createAuditLog, AUDIT_ACTIONS } from '@/lib/services/audit.service';
import { cancelDelivery, dispatchDelivery } from '@/lib/services/delivery.service';
import { allocateOrderRef as allocateOrderRefShared } from '@/lib/services/order-ref.service';
import { estimateWebsiteShippingFee } from '@/lib/services/shipping-fee.service';
import { resolveShippingChargeDecision } from '@/lib/delivery/shippingConfig.core';
import { ensureDeliveredCodEntry } from '@/lib/services/reconciliation-cod.service';
import { sendOrderStatusNotification } from '@/lib/notifications/customer-notifications.service';
import { bulkStatusRejection } from '@/lib/services/dispatchStatus.core';
import type {
  BulkStatusChangeInput,
  BulkCreateDeliveryInput,
  BulkDispatchDeliveriesInput,
  BulkResultItem,
} from '@/lib/validators/order.validators';
import type { WebsiteCheckoutInput } from '@/lib/validators/checkout.validators';
import type { DeliveryStatus } from '@/generated/prisma/client';
import {
  isValidQuantityForUnit,
  quantityValidationMessage,
  roundQuantity,
} from '@/lib/units/quantity.core';
import { readTenantVariantUnitCatalog } from '@/lib/services/productUnit.service';
import { resolveRawMaterialUnitLabels } from '@/lib/services/rawMaterialUnitCatalog.core';

/** Statuses from which an order may be advanced into the dispatch pipeline. */
const PRE_DISPATCH_STATUSES = ['PLACED', 'HOLD', 'PENDING_DISPATCH'] as const;

function isPreDispatch(status: string): boolean {
  return (PRE_DISPATCH_STATUSES as readonly string[]).includes(status);
}

/**
 * M28-02/BUG-98: allocate the next order reference for a tenant+year from the
 * `OrderRefCounter` row with an atomic increment. Must run inside the order
 * transaction so concurrent checkouts serialize (the unique constraint on
 * `Delivery([tenantId, orderRef])` is the hard backstop).
 */
async function allocateOrderRef(tx: Prisma.TransactionClient, tenantId: string): Promise<string> {
  return allocateOrderRefShared(tx, tenantId, 'ORD');
}

/** Thrown when a requested variant/quantity cannot be reserved. */
export class OutOfStockError extends Error {
  constructor(message = 'OUT_OF_STOCK') {
    // Keep the sentinel as the message so INF-02 / route mapping can match it.
    super(message);
    this.name = 'OutOfStockError';
  }
}

/** Thrown when a line quantity is not valid for the variant's unit. */
export class InvalidOrderQuantityError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InvalidOrderQuantityError';
  }
}

/**
 * Create a website order as a `Delivery` (source WEBSITE_CHECKOUT, status
 * PLACED) with a shipping-address snapshot. Used by the public checkout
 * endpoint so online orders appear immediately in the ERP Orders page.
 */
export async function createWebsiteOrder(
  tenantId: string,
  input: WebsiteCheckoutInput,
): Promise<{
  deliveryId: string;
  orderRef: string;
  shippingFee: string | null;
  /** Goods total (excl. shipping) as stored — used to quote the payable amount. */
  codAmount: string;
}> {
  setSentryTenantContext({ tenantId });

  // Default COD (unpaid-by-design). CARD orders start PENDING and are marked
  // PAID once the gateway confirms via IPN.
  const paymentMethod =
    input.paymentMethod === 'CARD' ? OrderPaymentMethod.CARD : OrderPaymentMethod.COD;
  const paymentStatus = OrderPaymentStatus.PENDING;

  // Price the delivery from the active rate card (single source of truth).
  // The website sends free-text city/district names + an optional total weight;
  // this resolves names to numeric ids and computes the fee that will be stored
  // on the Delivery and echoed back to the checkout for confirmation.
  const shipping = await estimateWebsiteShippingFee({
    tenantId,
    weightKg: input.totalWeightKg,
    cityName: input.cityName,
    districtName: input.districtName ?? undefined,
  });

  // ARGUS #292: a missing rate card must not become a free-shipping order.
  if (
    resolveShippingChargeDecision({
      configured: shipping.configured,
      shippingFee: shipping.shippingFee,
    }).blocked
  ) {
    throw new Error('SHIPPING_NOT_CONFIGURED');
  }

  // ARGUS #287: the catalogue has no per-unit weight, so the parcel weight has
  // to come from checkout. When it is missing the quote silently falls back to
  // the base rate; make that visible in logs and on the delivery audit trail
  // instead of pricing every online order as a zero-weight parcel.
  const weightSupplied = input.totalWeightKg !== undefined;
  if (!weightSupplied) {
    console.warn(
      `[createWebsiteOrder] tenant=${tenantId} order has no parcel weight; base rate applied (${shipping.shippingFee})`,
    );
  }

  const requestedLines = input.lines ?? [];
  const unitCatalog = await readTenantVariantUnitCatalog(tenantId);

  const delivery = await prisma.$transaction(
    async (tx) => {
      const orderRef = await allocateOrderRef(tx, tenantId);

      // M28-01/BUG-97: the checkout never read `input.lines` and stored whatever
      // totals the browser sent — guaranteed overselling and unpriceable orders.
      // Resolve every line server-side (tenant-scoped, live, in stock), compute
      // the totals from the DB prices, and reserve stock in the same transaction.
      const resolvedLines: Array<{
        variantId: string;
        productName: string;
        sku: string | null;
        quantity: number;
        unitPrice: Prisma.Decimal;
        lineTotal: Prisma.Decimal;
      }> = [];

      for (const line of requestedLines) {
        const variant = await tx.productVariant.findFirst({
          where: { id: line.variantId, tenantId, deletedAt: null },
          select: {
            id: true,
            sku: true,
            retailPrice: true,
            stockQuantity: true,
            unit: true,
            product: {
              select: {
                name: true,
                isArchived: true,
                deletedAt: true,
                showOnWebsite: true,
              },
            },
          },
        });

        if (
          !variant ||
          variant.product.isArchived ||
          variant.product.deletedAt ||
          !variant.product.showOnWebsite
        ) {
          throw new OutOfStockError('OUT_OF_STOCK');
        }

        const unitLabels = resolveRawMaterialUnitLabels(unitCatalog, variant.unit);
        if (
          !isValidQuantityForUnit(line.quantity, unitLabels.allowDecimal, {
            positive: true,
          })
        ) {
          throw new InvalidOrderQuantityError(
            quantityValidationMessage(unitLabels.allowDecimal, 'Order quantity'),
          );
        }
        const quantity = roundQuantity(line.quantity);

        // Atomic guarded decrement — concurrent buyers for the last unit cannot
        // both succeed (the loser matches 0 rows and we 409/out-of-stock).
        const decremented = await tx.productVariant.updateMany({
          where: { id: variant.id, stockQuantity: { gte: quantity } },
          data: { stockQuantity: { decrement: quantity } },
        });
        if (decremented.count === 0) {
          throw new OutOfStockError('OUT_OF_STOCK');
        }

        const unitPrice = new Prisma.Decimal(variant.retailPrice.toString());
        const lineTotal = unitPrice.times(quantity);
        resolvedLines.push({
          variantId: variant.id,
          productName: variant.product.name,
          sku: variant.sku ?? null,
          quantity,
          unitPrice,
          lineTotal,
        });

        await tx.stockMovement.create({
          data: {
            tenantId,
            variantId: variant.id,
            quantityDelta: -quantity,
            quantityBefore: roundQuantity(variant.stockQuantity),
            quantityAfter: roundQuantity(variant.stockQuantity - quantity),
            reason: 'WEBSITE_ORDER' as StockMovementReason,
            note: `Website order reservation`,
            actorId: null,
          },
        });
      }

      const hasLines = resolvedLines.length > 0;
      const computedCodAmount = resolvedLines.reduce(
        (sum, l) => sum.plus(l.lineTotal),
        new Prisma.Decimal(0),
      );
      const computedItemCount = roundQuantity(
        resolvedLines.reduce((sum, l) => sum + l.quantity, 0),
      );

      const created = await tx.delivery.create({
        data: {
          tenantId,
          source: 'WEBSITE_CHECKOUT',
          status: 'PLACED',
          orderRef,
          // ARGUS #288: `codAmount` stores the GOODS value only - it is the
          // PayHere amount basis and the invoice subtotal fallback. The
          // courier-facing collectable is goods + `shippingFee`, derived by
          // `collectableCodAmount` at dispatch / waybill / reconciliation time.
          codAmount: (hasLines
            ? computedCodAmount
            : new Prisma.Decimal(input.codAmount ?? 0)
          ).toFixed(2),
          itemCount: hasLines ? computedItemCount : (input.itemCount ?? 1),
          totalWeightKg:
            input.totalWeightKg !== undefined
              ? new Prisma.Decimal(input.totalWeightKg.toString()).toFixed(2)
              : null,
          shippingFee: shipping.shippingFee,
          notes: input.notes ?? null,
          paymentMethod,
          paymentStatus,
        },
        include: { address: true },
      });

      if (hasLines) {
        await tx.deliveryLine.createMany({
          data: resolvedLines.map((l) => ({
            tenantId,
            deliveryId: created.id,
            variantId: l.variantId,
            productNameSnapshot: l.productName,
            skuSnapshot: l.sku,
            quantity: l.quantity,
            unitPrice: l.unitPrice,
            lineTotal: l.lineTotal,
          })),
        });
      }

      const address = await tx.shippingAddress.create({
        data: {
          tenantId,
          fullName: input.fullName,
          phone: input.phone,
          phone2: input.phone2 ?? null,
          // PayHere requires a valid email on the checkout form; the IPN and
          // the order record keep it for receipts too.
          email: input.email ?? null,
          addressLine1: input.addressLine1,
          addressLine2: input.addressLine2 ?? null,
          cityName: input.cityName,
          cityId: shipping.destinationCityId ?? null,
          districtName: input.districtName ?? null,
          districtId: shipping.destinationDistrictId ?? null,
          postalCode: input.postalCode ?? null,
        },
      });

      await tx.delivery.update({ where: { id: created.id }, data: { addressId: address.id } });

      await tx.deliveryEvent.create({
        data: {
          tenantId,
          deliveryId: created.id,
          status: 'PLACED',
          source: 'WEBSITE',
          remarks: 'Order placed from website checkout',
          eventAt: new Date(),
        },
      });

      return { ...created, orderRef };
    },
    { timeout: 20_000 },
  );

  void createAuditLog({
    tenantId,
    actorId: null,
    actorRole: 'UNKNOWN',
    entityType: 'Delivery',
    entityId: delivery.id,
    action: AUDIT_ACTIONS.DELIVERY_CREATED,
    after: {
      source: 'WEBSITE_CHECKOUT',
      orderRef: delivery.orderRef,
      weightKg: input.totalWeightKg ?? null,
      weightSource: weightSupplied ? 'CHECKOUT' : 'MISSING',
      shippingFee: shipping.shippingFee,
    } as Prisma.InputJsonValue,
  });

  // Customer-facing email/SMS for the "order placed" event. Best-effort and
  // after commit: a provider outage never fails a paid order.
  void sendOrderStatusNotification(tenantId, delivery.id, 'PLACED');

  return {
    deliveryId: delivery.id,
    orderRef: delivery.orderRef,
    shippingFee: shipping.shippingFee,
    codAmount: delivery.codAmount.toString(),
  };
}

/**
 * Bulk status change for selected order deliveries. Updates `status` and writes
 * a `DeliveryEvent` per delivery. Returns per-id results.
 */
export async function bulkChangeOrderStatus(
  tenantId: string,
  userId: string,
  input: BulkStatusChangeInput,
): Promise<BulkResultItem[]> {
  setSentryTenantContext({ tenantId });

  const deliveries = await prisma.delivery.findMany({
    where: { id: { in: input.deliveryIds }, tenantId, deletedAt: null },
    select: {
      id: true,
      tenantId: true,
      orderRef: true,
      status: true,
      codAmount: true,
      codCollectableAmount: true,
      shippingFee: true,
      paymentMethod: true,
      paymentStatus: true,
      shipments: {
        orderBy: { createdAt: 'desc' },
        take: 1,
        select: { id: true, waybillId: true },
      },
    },
  });

  const found = new Map(deliveries.map((delivery) => [delivery.id, delivery]));
  const results: BulkResultItem[] = [];

  for (const id of input.deliveryIds) {
    const delivery = found.get(id);
    if (!delivery) {
      results.push({ id, ok: false, message: 'Delivery not found' });
      continue;
    }

    // ARGUS #263: one shared transition rule for the dialog and the API.
    // DELIVERED needs a dispatched parcel; FAILED/RETURNED belong to recovery
    // (which owns restock, packaging reversal and COD clearing).
    const shipment = delivery.shipments[0] ?? null;
    const rejection = bulkStatusRejection(
      delivery.status as DeliveryStatus,
      input.status as DeliveryStatus,
      Boolean(shipment),
    );
    if (rejection) {
      results.push({ id: delivery.id, ok: false, message: rejection });
      continue;
    }

    try {
      if (input.status === 'CANCELED') {
        // Cancellation has inventory, packaging and ledger side effects; reuse
        // the single source of truth instead of writing the status directly.
        await cancelDelivery(tenantId, delivery.id, userId, {});
        results.push({ id: delivery.id, ok: true });
        continue;
      }

      await prisma.$transaction(async (tx) => {
        await tx.delivery.update({
          where: { id: delivery.id },
          data: {
            status: input.status as DeliveryStatus,
            ...(input.status === 'DELIVERED' ? { deliveredAt: new Date() } : {}),
          },
        });
        await tx.deliveryEvent.create({
          data: {
            tenantId,
            deliveryId: delivery.id,
            status: input.status as DeliveryStatus,
            source: 'MANUAL',
            remarks: `Status changed to ${input.status}`,
            eventAt: new Date(),
          },
        });

        if (input.status === 'DELIVERED') {
          // ARGUS #511: one ledger entry per delivered unpaid COD parcel,
          // carrying the real waybill guaranteed by bulkStatusRejection.
          await ensureDeliveredCodEntry(
            tx,
            { ...delivery, status: 'DELIVERED' },
            shipment?.waybillId,
          );
        }
      });
      void sendOrderStatusNotification(tenantId, delivery.id, input.status);
      results.push({ id: delivery.id, ok: true });
    } catch (error) {
      results.push({
        id: delivery.id,
        ok: false,
        message: error instanceof Error ? error.message : 'Update failed',
      });
    }
  }

  void createAuditLog({
    tenantId,
    actorId: userId,
    actorRole: 'UNKNOWN',
    entityType: 'Delivery',
    entityId: `${input.deliveryIds.join(',')}`,
    action: AUDIT_ACTIONS.DELIVERY_STATUS_CHANGED,
    after: {
      status: input.status,
      count: results.filter((r) => r.ok).length,
    } as Prisma.InputJsonValue,
  });

  return results;
}

/**
 * Bulk "prepare for delivery" for selected orders. Advances any delivery that
 * is still in a pre-dispatch state to `PENDING_DISPATCH` (the dispatch-ready
 * state) so staff don't have to open the delivery page. Already-dispatched or
 * later-state orders are skipped and reported.
 */
export async function bulkCreateDeliveries(
  tenantId: string,
  userId: string,
  input: BulkCreateDeliveryInput,
): Promise<BulkResultItem[]> {
  setSentryTenantContext({ tenantId });

  const deliveries = await prisma.delivery.findMany({
    where: { id: { in: input.deliveryIds }, tenantId, deletedAt: null },
    select: { id: true, orderRef: true, status: true },
  });

  const results: BulkResultItem[] = [];
  for (const delivery of deliveries) {
    if (!isPreDispatch(delivery.status)) {
      results.push({
        id: delivery.id,
        ok: false,
        message: `Cannot prepare order in ${delivery.status}`,
      });
      continue;
    }
    if (delivery.status === 'PENDING_DISPATCH') {
      results.push({ id: delivery.id, ok: false, message: 'Already ready for delivery' });
      continue;
    }
    try {
      await prisma.$transaction(async (tx) => {
        await tx.delivery.update({
          where: { id: delivery.id },
          data: { status: 'PENDING_DISPATCH' },
        });
        await tx.deliveryEvent.create({
          data: {
            tenantId,
            deliveryId: delivery.id,
            status: 'PENDING_DISPATCH',
            source: 'MANUAL',
            remarks: 'Prepared for delivery (bulk)',
            eventAt: new Date(),
          },
        });
      });
      results.push({ id: delivery.id, ok: true });
    } catch (error) {
      results.push({
        id: delivery.id,
        ok: false,
        message: error instanceof Error ? error.message : 'Update failed',
      });
    }
  }

  void createAuditLog({
    tenantId,
    actorId: userId,
    actorRole: 'UNKNOWN',
    entityType: 'Delivery',
    entityId: `${input.deliveryIds.join(',')}`,
    action: AUDIT_ACTIONS.DELIVERY_STATUS_CHANGED,
    after: { preparedCount: results.filter((r) => r.ok).length } as Prisma.InputJsonValue,
  });

  return results;
}

/**
 * Bulk courier dispatch for selected deliveries. Each ready delivery is sent
 * through the same single-dispatch pipeline (AUTO waybill, auto packaging
 * deduction); per-row failures are returned so one bad parcel never blocks the
 * rest of the selection.
 */
export async function bulkDispatchDeliveries(
  tenantId: string,
  userId: string,
  input: BulkDispatchDeliveriesInput,
): Promise<BulkResultItem[]> {
  setSentryTenantContext({ tenantId });

  const deliveries = await prisma.delivery.findMany({
    where: { id: { in: input.deliveryIds }, tenantId, deletedAt: null },
    select: { id: true, orderRef: true },
  });
  const found = new Map(deliveries.map((delivery) => [delivery.id, delivery]));
  const results: BulkResultItem[] = [];

  for (const id of input.deliveryIds) {
    if (!found.has(id)) {
      results.push({ id, ok: false, message: 'Delivery not found' });
      continue;
    }
    try {
      await dispatchDelivery(tenantId, id, userId, { waybillMode: 'AUTO' });
      results.push({ id, ok: true });
    } catch (error) {
      results.push({
        id,
        ok: false,
        message: error instanceof Error ? error.message : 'Dispatch failed',
      });
    }
  }

  void createAuditLog({
    tenantId,
    actorId: userId,
    actorRole: 'UNKNOWN',
    entityType: 'Delivery',
    entityId: `${input.deliveryIds.join(',')}`,
    action: AUDIT_ACTIONS.DELIVERY_DISPATCHED,
    after: { dispatchedCount: results.filter((result) => result.ok).length },
  });

  return results;
}
