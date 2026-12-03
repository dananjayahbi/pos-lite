import { prisma } from '@/lib/prisma';
import { buildSaleVoidedCopy } from './sale-alert-copy';

/**
 * ARGUS #52 — rewrite the sale-completed alerts for a sale that was just
 * voided, so recipients no longer see "Sale Completed" with a stale amount.
 *
 * ARGUS #1117: the rewritten row is marked READ, not unread. A void is the end
 * of a transaction, not new work for the owner - re-surfacing every void kept
 * the unread inbox dominated by dead sales. The row stays in the ledger (and
 * keeps the "Voided" copy) for anyone reviewing "all".
 *
 * Existing rows keep their `SALE_COMPLETED` type (no new enum value/migration);
 * if the sale predates the alerts (or they were cleared), owner/manager
 * recipients still get a void record, also written as read.
 *
 * Intentionally non-transactional: it runs after the void transaction commits
 * and is best-effort, matching the other notification producers.
 */
export async function notifySaleVoided(
  tenantId: string,
  sale: { id: string; totalAmount: number | string },
): Promise<number> {
  const { title, body } = buildSaleVoidedCopy(sale.id, sale.totalAmount);

  const updated = await prisma.notificationRecord.updateMany({
    where: {
      tenantId,
      type: 'SALE_COMPLETED',
      relatedEntityType: 'Sale',
      relatedEntityId: sale.id,
    },
    data: { title, body, isRead: true },
  });

  if (updated.count > 0) return updated.count;

  const recipients = await prisma.user.findMany({
    where: { tenantId, role: { in: ['OWNER', 'MANAGER'] }, isActive: true, deletedAt: null },
    select: { id: true },
  });
  if (recipients.length === 0) return 0;

  await prisma.notificationRecord.createMany({
    data: recipients.map((recipient) => ({
      tenantId,
      recipientId: recipient.id,
      type: 'SALE_COMPLETED' as const,
      title,
      body,
      relatedEntityType: 'Sale',
      relatedEntityId: sale.id,
      isRead: true,
    })),
  });

  return recipients.length;
}
