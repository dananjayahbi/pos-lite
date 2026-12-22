import type { DeliveryStatus } from '@/generated/prisma/client';
import {
  DISPATCH_QUEUE_STATUSES,
  parseDispatchStatusSelection,
  resolveDispatchStatuses,
  type DispatchStatusSelection,
} from './dispatchQueue';

/**
 * The merged Deliveries & Dispatch page is split into two tabs:
 *  - "queue": the dispatch work queue (PLACED + PENDING_DISPATCH), no dropdown
 *  - "all": every other status through the status dropdown
 */
export type DeliveryTab = 'queue' | 'all';

export interface DeliveryViewState {
  tab: DeliveryTab;
  selection: DispatchStatusSelection;
}

/**
 * Resolve the tab and status selection from URL query params.
 *
 * Old links such as /orders?status=DELIVERED open the All Deliveries tab with
 * that status selected, while /delivery?status=queue still lands on the queue.
 */
export function parseDeliveryView(
  tabParam: string | null | undefined,
  statusParam: string | null | undefined,
): DeliveryViewState {
  if (tabParam === 'queue') return { tab: 'queue', selection: 'queue' };

  if (tabParam === 'all') {
    if (!statusParam || statusParam === 'all' || statusParam === 'queue') {
      return { tab: 'all', selection: null };
    }
    const parsed = parseDispatchStatusSelection(statusParam);
    return { tab: 'all', selection: parsed === 'queue' ? null : parsed };
  }

  if (!statusParam || statusParam === 'queue') {
    return { tab: 'queue', selection: 'queue' };
  }
  if (statusParam === 'all') {
    return { tab: 'all', selection: null };
  }
  const parsed = parseDispatchStatusSelection(statusParam);
  if (parsed === 'queue') {
    return { tab: 'queue', selection: 'queue' };
  }
  return { tab: 'all', selection: parsed };
}

/** Statuses to request for the active tab. */
export function resolveTabStatuses(
  tab: DeliveryTab,
  selection: DispatchStatusSelection,
): DeliveryStatus[] | null {
  if (tab === 'queue') return [...DISPATCH_QUEUE_STATUSES];
  return resolveDispatchStatuses(selection === 'queue' ? null : selection);
}

/** Queue + all-delivery counts for the tab labels, from the server status counts. */
export function deliveryTabCounts(counts: Record<string, number> | undefined): {
  queue: number | undefined;
  all: number | undefined;
} {
  if (!counts) return { queue: undefined, all: undefined };
  const queue = (counts.PLACED ?? 0) + (counts.PENDING_DISPATCH ?? 0);
  const all = Object.values(counts).reduce(
    (total, value) => total + (Number.isFinite(value) ? value : 0),
    0,
  );
  return { queue, all };
}
