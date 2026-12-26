import { prisma } from '@/lib/prisma';
import { isLowStockVariant } from '@/lib/inventory/lowStockPredicate';

/**
 * ARGUS #1116 - close low-stock alerts that no longer describe reality.
 *
 * Alerts are written on the way down (sale / manual adjustment / stock take)
 * and nothing removed them when stock was replenished, so an owner kept a
 * permanent unread "low on stock" row for a variant that had recovered (or was
 * archived/deleted). Before the inbox is read, re-check the variant's current
 * stock and mark the stale rows read; no schema change is needed because
 * `isRead` is the inbox's resolved state.
 *
 * Kept out of `low-stock-alert.ts` so the alert-writing rules stay free of a
 * database import. Best-effort: callers must not fail the inbox when this
 * throws. Returns the number of rows resolved.
 */
export async function resolveRecoveredLowStockAlerts(
  tenantId: string,
  recipientId: string,
): Promise<number> {
  const alerts = await prisma.notificationRecord.findMany({
    where: {
      tenantId,
      recipientId,
      type: 'LOW_STOCK_ALERT',
      isRead: false,
      relatedEntityType: 'ProductVariant',
      relatedEntityId: { not: null },
    },
    select: { relatedEntityId: true },
  });

  const variantIds = [
    ...new Set(
      alerts
        .map((alert) => alert.relatedEntityId)
        .filter((id): id is string => typeof id === 'string' && id.length > 0),
    ),
  ];
  if (variantIds.length === 0) return 0;

  const variants = await prisma.productVariant.findMany({
    where: { tenantId, id: { in: variantIds } },
    select: {
      id: true,
      stockQuantity: true,
      lowStockThreshold: true,
      deletedAt: true,
      product: {
        select: { isArchived: true, deletedAt: true, lowStockAlertsEnabled: true },
      },
    },
  });

  const stillLow = new Set(
    variants
      .filter(
        (variant) =>
          variant.deletedAt === null &&
          variant.product.isArchived === false &&
          variant.product.deletedAt === null &&
          isLowStockVariant({
            stockQuantity: variant.stockQuantity,
            lowStockThreshold: variant.lowStockThreshold,
            lowStockAlertsEnabled: variant.product.lowStockAlertsEnabled,
          }),
      )
      .map((variant) => variant.id),
  );

  // A variant that recovered, was archived or was deleted (missing from the
  // result) no longer supports the alert.
  const staleIds = variantIds.filter((id) => !stillLow.has(id));
  if (staleIds.length === 0) return 0;

  const resolved = await prisma.notificationRecord.updateMany({
    where: {
      tenantId,
      recipientId,
      type: 'LOW_STOCK_ALERT',
      isRead: false,
      relatedEntityId: { in: staleIds },
    },
    data: { isRead: true },
  });

  return resolved.count;
}
