import 'server-only';

import type { Prisma } from '@/generated/prisma/client';

/**
 * Prefix of the reference being allocated. Storefront orders use `ORD`, manual
 * ERP deliveries use `DEL`.
 */
export type OrderRefPrefix = 'ORD' | 'DEL';

/** The transaction surface the allocator needs (both Prisma client shapes fit). */
export type OrderRefTx = {
  orderRefCounter: Pick<Prisma.TransactionClient['orderRefCounter'], 'upsert'>;
  delivery: Pick<Prisma.TransactionClient['delivery'], 'findFirst'>;
};

/**
 * How many counter increments are tried when a number is already taken by the
 * other prefix's history. 100 is far more than the gap a legacy install can
 * accumulate; hitting it means the counter itself is broken.
 */
const MAX_ALLOCATION_ATTEMPTS = 100;

/**
 * Allocate the next order reference for a tenant+year from `OrderRefCounter`.
 *
 * The storefront (`ORD-…`) and manual deliveries (`DEL-…`) deliberately share
 * one counter, so a freshly allocated sequence number may already be used by
 * the *other* prefix' historical orders (for example `ORD-2026-000026` exists
 * from before the shared counter was introduced). Composing the ref and
 * checking `Delivery(tenantId, orderRef)` skips those gaps instead of failing
 * the customer's checkout with a unique-constraint error.
 *
 * Must run inside the order transaction: concurrent allocations serialize on
 * the counter row, and the unique constraint remains the hard backstop.
 */
export async function allocateOrderRef(
  tx: OrderRefTx,
  tenantId: string,
  prefix: OrderRefPrefix,
  year = new Date().getFullYear(),
): Promise<string> {
  for (let attempt = 0; attempt < MAX_ALLOCATION_ATTEMPTS; attempt += 1) {
    const counter = await tx.orderRefCounter.upsert({
      where: { tenantId_year: { tenantId, year } },
      create: { tenantId, year, lastSeq: 1 },
      update: { lastSeq: { increment: 1 } },
    });
    // 6 digits keeps the format unambiguous well past 10k orders/year.
    const orderRef = `${prefix}-${year}-${String(counter.lastSeq).padStart(6, '0')}`;
    const taken = await tx.delivery.findFirst({
      where: { tenantId, orderRef },
      select: { id: true },
    });
    if (!taken) return orderRef;
  }
  throw new Error('ORDER_REF_ALLOCATION_FAILED');
}
