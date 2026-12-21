import 'server-only';

import Decimal from 'decimal.js';

import type { DeliveryStatus } from '@/generated/prisma/client';
import { ApiError } from '@/lib/api/errors';
import { allocateOrderRef } from '@/lib/services/order-ref.service';
import { createAuditLogInTransaction, AUDIT_ACTIONS } from '@/lib/services/audit.service';
import type { TxClient } from '@/lib/services/inventory.service';

/**
 * A Record Sale that ships to the customer creates the sale and the delivery
 * together. Keeping both writes in the sale's transaction means an order can
 * never be charged without the dispatch record (or vice versa), and the
 * delivery appears immediately in Dispatch Orders.
 *
 * Accounting rules encoded here:
 * - the customer paid at the counter, so the delivery is PAID and the courier
 *   collects 0;
 * - `codAmount` is the goods value only (sale total minus delivery charge), so
 *   shipping is charged exactly once;
 * - `shippingFee` is copied from the sale's Delivery Charge — never recomputed
 *   from the rate card.
 */

export interface SaleDeliveryAddressInput {
  fullName: string;
  phone: string;
  addressLine1: string;
  addressLine2?: string | undefined;
  cityName: string;
  cityId?: number | undefined;
  districtName?: string | undefined;
  districtId?: number | undefined;
  postalCode?: string | undefined;
}

export interface SaleDeliveryLineInput {
  variantId: string;
  productNameSnapshot: string;
  sku: string;
  quantity: number;
  unitPrice: Decimal | number | string;
  lineTotal: Decimal | number | string;
}

export interface CreateSaleDeliveryInput {
  saleId: string;
  customerId: string | null;
  address: SaleDeliveryAddressInput;
  /** Goods value: sale total minus the delivery charge. */
  goodsAmount: Decimal | number | string;
  /** The sale's Delivery Charge, used as-is. */
  shippingFee: Decimal | number | string;
  totalWeightKg?: number | undefined;
  itemCount: number;
  lines: SaleDeliveryLineInput[];
  notes?: string | undefined;
}

const PRE_DISPATCH_STATUSES: readonly DeliveryStatus[] = ['PLACED', 'PENDING_DISPATCH', 'HOLD'];

export async function createSaleDeliveryInTx(
  tx: TxClient,
  tenantId: string,
  userId: string,
  input: CreateSaleDeliveryInput,
) {
  const existing = await tx.delivery.findFirst({
    where: { tenantId, saleId: input.saleId },
    select: { id: true },
  });
  if (existing) {
    throw new ApiError(
      409,
      'DELIVERY_ALREADY_EXISTS_FOR_SALE',
      'This sale already has a delivery. A sale can only be delivered once.',
      { path: ['deliverToCustomer'] },
    );
  }

  const goodsAmount = new Decimal(input.goodsAmount).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
  const shippingFee = new Decimal(input.shippingFee).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
  const orderRef = await allocateOrderRef(tx, tenantId, 'DEL');

  const created = await tx.delivery.create({
    data: {
      tenantId,
      source: 'POS',
      status: 'PENDING_DISPATCH',
      orderRef,
      saleId: input.saleId,
      customerId: input.customerId,
      codAmount: goodsAmount.toFixed(2),
      declaredValue: goodsAmount.toFixed(2),
      itemCount: input.itemCount,
      totalWeightKg:
        input.totalWeightKg !== undefined
          ? new Decimal(input.totalWeightKg).toFixed(2)
          : null,
      shippingFee: shippingFee.toFixed(2),
      // Paid at the counter: the courier must not collect anything. COD is
      // kept as the method so the record reads naturally in Dispatch Orders.
      paymentMethod: 'COD',
      paymentStatus: 'PAID',
      notes: input.notes ?? null,
      holdExpiresAt: null,
    },
  });

  const address = await tx.shippingAddress.create({
    data: {
      tenantId,
      customerId: input.customerId,
      fullName: input.address.fullName,
      phone: input.address.phone,
      addressLine1: input.address.addressLine1,
      addressLine2: input.address.addressLine2 ?? null,
      cityName: input.address.cityName,
      cityId: input.address.cityId ?? null,
      districtName: input.address.districtName ?? null,
      districtId: input.address.districtId ?? null,
      postalCode: input.address.postalCode ?? null,
    },
  });

  await tx.delivery.update({
    where: { id: created.id },
    data: { addressId: address.id },
  });

  if (input.lines.length > 0) {
    await tx.deliveryLine.createMany({
      data: input.lines.map((line) => ({
        tenantId,
        deliveryId: created.id,
        variantId: line.variantId,
        productNameSnapshot: line.productNameSnapshot,
        skuSnapshot: line.sku,
        quantity: line.quantity,
        unitPrice: new Decimal(line.unitPrice).toFixed(2),
        lineTotal: new Decimal(line.lineTotal).toFixed(2),
      })),
    });
  }

  await tx.deliveryEvent.create({
    data: {
      tenantId,
      deliveryId: created.id,
      status: 'PENDING_DISPATCH',
      source: 'INTERNAL',
      createdById: userId,
      remarks: 'Delivery created with the sale (paid at counter)',
    },
  });

  await createAuditLogInTransaction(tx, {
    tenantId,
    actorId: userId,
    actorRole: 'UNKNOWN',
    entityType: 'Delivery',
    entityId: created.id,
    action: AUDIT_ACTIONS.DELIVERY_CREATED,
    after: {
      orderRef,
      saleId: input.saleId,
      codAmount: goodsAmount.toFixed(2),
      shippingFee: shippingFee.toFixed(2),
      paymentStatus: 'PAID',
      status: 'PENDING_DISPATCH',
    },
  });

  return { id: created.id, orderRef };
}

/**
 * Cancel the delivery linked to a voided or fully returned sale.
 *
 * The sale/return path already owns stock movements, so this helper must NOT
 * restock — it only clears the dispatch record and its COD receivable. A parcel
 * already handed to the courier is left alone (the carrier cannot be recalled
 * from here); the returned status explains why.
 */
export async function cancelSaleDeliveryInTx(
  tx: TxClient,
  tenantId: string,
  saleId: string,
  userId: string,
  reason: string,
): Promise<{ canceled: boolean; status?: DeliveryStatus }> {
  const delivery = await tx.delivery.findFirst({
    where: { tenantId, saleId, deletedAt: null },
    select: { id: true, status: true },
  });
  if (!delivery) return { canceled: false };
  if (delivery.status === 'CANCELED') return { canceled: false, status: delivery.status };
  if (!PRE_DISPATCH_STATUSES.includes(delivery.status)) {
    // Dispatched/delivered parcels cannot be recalled locally.
    return { canceled: false, status: delivery.status };
  }

  const claimed = await tx.delivery.updateMany({
    where: { id: delivery.id, tenantId, status: { in: [...PRE_DISPATCH_STATUSES] } },
    data: { status: 'CANCELED', canceledAt: new Date(), canceledById: userId, failureReason: reason },
  });
  if (claimed.count === 0) return { canceled: false, status: delivery.status };

  await tx.deliveryEvent.create({
    data: {
      tenantId,
      deliveryId: delivery.id,
      status: 'CANCELED',
      source: 'INTERNAL',
      createdById: userId,
      remarks: reason,
    },
  });

  // A cancelled delivery must not remain a COD receivable.
  await tx.reconciliationLedgerEntry.updateMany({
    where: {
      tenantId,
      deliveryId: delivery.id,
      status: { in: ['PENDING_SETTLEMENT', 'MATCHED', 'PARTIAL_MATCH', 'DISCREPANCY'] },
    },
    data: {
      status: 'CLEARED',
      expectedCod: 0,
      expectedNetPayout: 0,
      settledAmount: 0,
      settledAt: new Date(),
      discrepancyNote: 'Delivery cancelled because its sale was reversed',
    },
  });

  return { canceled: true, status: 'CANCELED' };
}
