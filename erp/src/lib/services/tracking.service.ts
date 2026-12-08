import 'server-only';

import { prisma } from '@/lib/prisma';
import { setSentryTenantContext } from '@/lib/sentry/context';
import { updateShipmentStatus } from '@/lib/services/shipment.service';
import { createAuditLog, AUDIT_ACTIONS } from '@/lib/services/audit.service';
import { resolveAdapterForAccount } from '@/lib/courier/registry';
import { decryptCourierAccount } from '@/lib/courier/credentials';
import {
  TERMINAL_SHIPMENT_STATUSES,
  isDeliveryStatusAdvance,
  MIN_TRACKING_INTERVAL_MS,
  TRACKING_BATCH_SIZE,
} from '@/lib/constants/courier';
import { ensureDeliveredCodEntry } from '@/lib/services/reconciliation-cod.service';
import { sendOrderStatusNotification } from '@/lib/notifications/customer-notifications.service';
import type { CourierAdapter, CourierTracking } from '@/lib/courier/types';
import type { DeliveryStatus } from '@/generated/prisma/client';

/**
 * Tracking service — the no-webhook substitute. A cron route calls
 * processDueTrackingChecks() which polls non-terminal shipments in throttled
 * batches, diffs statuses, writes events, and triggers side effects.
 */

/**
 * Apply a single tracking payload to a shipment + delivery.
 * Idempotent: only inserts NEW events (dedup by name + eventAt) and advances
 * the delivery status to the mapped business status.
 */
export async function applyTrackingUpdate(
  shipmentId: string,
  deliveryId: string,
  tenantId: string,
  tracking: CourierTracking,
  adapter: Pick<CourierAdapter, 'mapStatus'>,
): Promise<{ changed: boolean; deliveryStatus: DeliveryStatus }> {
  setSentryTenantContext({ tenantId });

  const shipment = await prisma.courierShipment.findUnique({ where: { id: shipmentId } });
  if (!shipment) return { changed: false, deliveryStatus: 'IN_TRANSIT' };

  const mapped = adapter.mapStatus(tracking.currentStatus);
  const existingEvents = await prisma.deliveryEvent.findMany({
    where: { shipmentId },
    select: { rawStatusName: true, eventAt: true },
  });
  const existingKeys = new Set(
    existingEvents.map((e) => `${e.rawStatusName ?? ''}|${e.eventAt?.toISOString() ?? ''}`),
  );

  // Insert new history events (dedup by name + timestamp).
  const newEvents = tracking.statusHistory.filter(
    (h) => !existingKeys.has(`${h.name}|${h.addedDate ? new Date(h.addedDate).toISOString() : ''}`),
  );

  const changed = newEvents.length > 0 || shipment.status !== mapped.shipment;

  // Set when the delivery's business status actually advances, so the customer
  // is notified once per real transition (polling is idempotent).
  const transition: { status: DeliveryStatus | null } = { status: null };

  await prisma.$transaction(async (tx) => {
    await updateShipmentStatus(
      { id: shipmentId, deliveryId },
      {
        status: mapped.shipment,
        rawStatus: tracking.currentStatus ?? shipment.rawStatus,
        hubWeightKg: tracking.weightKg !== undefined ? String(tracking.weightKg) : undefined,
        deliveredAt: mapped.delivery === 'DELIVERED' ? new Date() : undefined,
        failureReason: mapped.delivery === 'FAILED' ? tracking.statusHistory.at(-1)?.remarks : undefined,
      },
      { tx },
    );

    await tx.courierShipment.update({
      where: { id: shipmentId },
      data: { lastRawResponse: tracking.raw as never, carrierLastSyncedAt: new Date() },
    });

    if (newEvents.length > 0) {
      await tx.deliveryEvent.createMany({
        data: newEvents.map((h) => {
          // Map each history row on its own; using the current status for every
          // row made an entire timeline read "delivered" after the last poll.
          const eventStatus = adapter.mapStatus(h.name);
          return {
            tenantId,
            deliveryId,
            shipmentId,
            status: eventStatus.delivery,
            carrierStatus: eventStatus.shipment,
            rawStatusName: h.name,
            remarks: h.remarks ?? null,
            eventAt: h.addedDate ? new Date(h.addedDate) : new Date(),
            source: 'CARRIER' as const,
          };
        }),
      });
    }

    // Advance the delivery business status. Terminal states never regress, and
    // out-of-order carrier polls cannot move the delivery backwards.
    const delivery = await tx.delivery.findUnique({ where: { id: deliveryId } });
    if (
      delivery &&
      isDeliveryStatusAdvance(delivery.status as DeliveryStatus, mapped.delivery)
    ) {
      await tx.delivery.update({
        where: { id: deliveryId },
        data: {
          status: mapped.delivery,
          ...(mapped.delivery === 'DELIVERED' ? { deliveredAt: new Date() } : {}),
        },
      });
      transition.status = mapped.delivery;

      if (mapped.delivery === 'DELIVERED') {
        // ARGUS #511: one ledger entry per delivered unpaid COD parcel.
        await ensureDeliveredCodEntry(
          tx,
          { ...delivery, status: 'DELIVERED' },
          shipment.waybillId,
        );
      }

      if (mapped.delivery === 'RETURNED') {
        // A returned parcel is no longer receivable.
        await tx.reconciliationLedgerEntry.updateMany({
          where: {
            tenantId,
            deliveryId,
            status: { in: ['PENDING_SETTLEMENT', 'MATCHED', 'PARTIAL_MATCH', 'DISCREPANCY'] },
          },
          data: {
            status: 'CLEARED',
            expectedCod: 0,
            expectedNetPayout: 0,
            settledAmount: 0,
            settledAt: new Date(),
            discrepancyNote: 'Delivery returned',
          },
        });
      }
    }
  });

  if (transition.status) {
    // Customer-facing email/SMS for the new delivery status. Best-effort: a
    // notification failure never prevents the tracking sync from committing.
    void sendOrderStatusNotification(tenantId, deliveryId, transition.status);
  }

  if (changed) {
    void createAuditLog({
      tenantId,
      actorId: null,
      actorRole: 'SYSTEM',
      entityType: 'CourierShipment',
      entityId: shipmentId,
      action: AUDIT_ACTIONS.DELIVERY_STATUS_CHANGED,
      after: { shipmentStatus: mapped.shipment, deliveryStatus: mapped.delivery },
    });
  }

  return { changed, deliveryStatus: mapped.delivery };
}

/** Poll due non-terminal shipments in bounded, per-tenant batches. */
export async function processDueTrackingChecks(): Promise<{ processed: number; failed: number }> {
  const now = new Date();
  const cutoff = new Date(now.getTime() - MIN_TRACKING_INTERVAL_MS);

  const due = await prisma.courierShipment.findMany({
    where: {
      status: { notIn: TERMINAL_SHIPMENT_STATUSES },
      OR: [{ carrierLastSyncedAt: null }, { carrierLastSyncedAt: { lt: cutoff } }],
    },
    include: { delivery: { select: { id: true, tenantId: true } } },
    orderBy: { carrierLastSyncedAt: 'asc' },
    take: TRACKING_BATCH_SIZE,
  });

  // Group by tenant so each tenant authenticates at most once per run.
  const tenantIds = Array.from(new Set(due.map((s) => s.delivery.tenantId)));
  const tokensByTenant = new Map<string, { token: string; adapter: CourierAdapter }>();

  for (const tenantId of tenantIds) {
    const account = await prisma.courierAccount.findFirst({ where: { tenantId, isActive: true } });
    if (!account) continue;
    const adapter = resolveAdapterForAccount(account);
    const credentials = decryptCourierAccount(account);
    const auth = await adapter.authenticate({
      email: credentials.email ?? undefined,
      password: credentials.password ?? undefined,
      apiKey: credentials.apiKey ?? undefined,
      env: credentials.env,
    });
    if (auth.ok) tokensByTenant.set(tenantId, { token: auth.data, adapter });
  }

  let processed = 0;
  let failed = 0;

  for (const shipment of due) {
    const entry = tokensByTenant.get(shipment.delivery.tenantId);
    if (!entry) {
      failed++;
      continue;
    }

    const result = await entry.adapter.track(shipment.env, entry.token, shipment.waybillId);
    if (!result.ok) {
      failed++;
      continue;
    }

    await applyTrackingUpdate(
      shipment.id,
      shipment.deliveryId,
      shipment.delivery.tenantId,
      result.data,
      entry.adapter,
    );
    processed++;
  }

  return { processed, failed };
}

/** Export a helper for the "is terminal" check used by callers. */
export { isTerminalShipmentStatus } from '@/lib/services/shipment.service';
