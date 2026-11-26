/**
 * ARGUS #182 — stock-take row actions.
 *
 * A session awaiting approval has no counting work left; the Review link must
 * open the approval screen. In-progress sessions keep the counting page.
 */
export interface StockTakeAction {
  href: string;
  label: string;
}

/**
 * ARGUS #1169 — human label for a stock-take status.
 *
 * The session header rendered the raw enum with underscores swapped for
 * spaces (`PENDING APPROVAL`). Every status now uses the same title-cased
 * label as the list badges.
 */
const STOCK_TAKE_STATUS_LABELS: Record<string, string> = {
  IN_PROGRESS: 'In Progress',
  PENDING_APPROVAL: 'Pending Approval',
  APPROVED: 'Approved',
  REJECTED: 'Rejected',
  CANCELLED: 'Cancelled',
};

export function stockTakeStatusLabel(status: string | null | undefined): string {
  if (!status) return 'Unknown';
  return STOCK_TAKE_STATUS_LABELS[status] ?? status.replace(/_/g, ' ');
}

export function stockTakeAction(
  sessionId: string,
  status: string | null | undefined,
): StockTakeAction {
  const detailHref = `/stock-control/stock-takes/${sessionId}`;

  if (status === 'IN_PROGRESS') {
    return { href: detailHref, label: 'Continue Counting' };
  }
  if (status === 'PENDING_APPROVAL') {
    return { href: `${detailHref}/review`, label: 'Review' };
  }
  return { href: detailHref, label: 'View Details' };
}
