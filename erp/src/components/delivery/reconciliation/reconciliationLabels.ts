/**
 * Human labels for the courier reconciliation surfaces (ARGUS #1265).
 *
 * The page printed raw database enums: an import run showed `COMPLETED` /
 * `FAILED`, and the comparison's system side showed `DELIVERED` next to the
 * sheet's `Delivered`. One vocabulary keeps the two sides comparable and the
 * status text readable.
 */

const IMPORT_STATUS_LABELS: Record<string, string> = {
  PENDING: 'Pending',
  PROCESSING: 'Processing',
  COMPLETED: 'Completed',
  FAILED: 'Failed',
};

const DELIVERY_STATUS_LABELS: Record<string, string> = {
  PLACED: 'Placed',
  PENDING_DISPATCH: 'Pending dispatch',
  HOLD: 'On hold',
  PENDING_PICKUP: 'Pending pickup',
  SUBMITTED: 'Submitted',
  PROCESSING: 'Processing',
  PICKED_UP: 'Picked up',
  DISPATCHED: 'Dispatched',
  IN_TRANSIT: 'In transit',
  OUT_FOR_DELIVERY: 'Out for delivery',
  DELIVERED: 'Delivered',
  FAILED: 'Failed',
  RETURNED: 'Returned',
  CANCELED: 'Cancelled',
  CANCELLED: 'Cancelled',
};

const DISPUTE_STATUS_LABELS: Record<string, string> = {
  OPEN: 'Open',
  UNDER_REVIEW: 'Under review',
  ACCEPTED: 'Accepted',
  REJECTED: 'Rejected',
  CLOSED: 'Closed',
};

/**
 * Label an enum or a courier-sheet status through the same map. Values already
 * written for humans (`Delivered`) normalise to the same key, and unknown text
 * is returned unchanged rather than hidden.
 */
function statusLabel(value: string | null | undefined, labels: Record<string, string>): string {
  if (value === null || value === undefined) return '-';
  const text = value.trim();
  if (text === '') return '-';
  const key = text.toUpperCase().replace(/[\s-]+/g, '_');
  return labels[key] ?? text;
}

export function importStatusLabel(status: string | null | undefined): string {
  return statusLabel(status, IMPORT_STATUS_LABELS);
}

export function deliveryStatusLabel(status: string | null | undefined): string {
  return statusLabel(status, DELIVERY_STATUS_LABELS);
}

export function disputeStatusLabel(status: string | null | undefined): string {
  return statusLabel(status, DISPUTE_STATUS_LABELS);
}
