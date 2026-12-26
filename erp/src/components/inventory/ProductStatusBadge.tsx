'use client';

import { resolveProductStatusBadge } from '@/lib/inventory/stockState';

interface ProductStatusBadgeProps {
  isArchived: boolean;
  /** True in the soft-deleted ("Deleted") inventory view (ARGUS #149). */
  isDeleted?: boolean;
  showOnPos?: boolean;
  showOnWebsite?: boolean;
  lowStockAlertsEnabled?: boolean;
  variants: Array<{ stockQuantity: number; lowStockThreshold: number }>;
}

const BADGE_CLASS = 'inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium';

export function ProductStatusBadge({
  isArchived,
  isDeleted = false,
  showOnPos,
  showOnWebsite,
  lowStockAlertsEnabled,
  variants,
}: ProductStatusBadgeProps) {
  const kind = resolveProductStatusBadge({ isDeleted, isArchived, variants });

  let statusBadge;
  // Lifecycle states take precedence over stock: a deleted or archived row is
  // never described as Low Stock / Out of Stock (ARGUS #149).
  if (kind === 'DELETED') {
    statusBadge = (
      <span className={`${BADGE_CLASS} bg-espresso/10 text-espresso`}>
        Deleted
      </span>
    );
  } else if (kind === 'ARCHIVED') {
    statusBadge = (
      <span className={`${BADGE_CLASS} bg-mist text-espresso`}>
        Archived
      </span>
    );
  } else if (kind === 'OUT_OF_STOCK') {
    // One shared rule with the low/out-of-stock filters (ARGUS #142), so the
    // badge always agrees with the filter that produced the row.
    statusBadge = (
      <span className={`${BADGE_CLASS} text-pearl`} style={{ backgroundColor: '#9B2226' }}>
        Out of Stock
      </span>
    );
  } else if (kind === 'LOW_STOCK') {
    statusBadge = (
      <span className={`${BADGE_CLASS} text-pearl`} style={{ backgroundColor: '#B7791F' }}>
        Low Stock
      </span>
    );
  } else {
    statusBadge = (
      <span className={`${BADGE_CLASS} text-pearl`} style={{ backgroundColor: '#2D6A4F' }}>
        Active
      </span>
    );
  }

  const hasChannelBadges =
    showOnPos === false || showOnWebsite === false || lowStockAlertsEnabled === false;
  if (!hasChannelBadges) return statusBadge;

  return (
    <span className="inline-flex flex-wrap items-center gap-1">
      {statusBadge}
      {showOnPos === false && (
        <span className={`${BADGE_CLASS} bg-mist text-espresso`}>POS Hidden</span>
      )}
      {showOnWebsite === false && (
        <span className={`${BADGE_CLASS} bg-mist text-espresso`}>Website Hidden</span>
      )}
      {lowStockAlertsEnabled === false && (
        <span className={`${BADGE_CLASS} bg-mist text-espresso`}>Alerts Off</span>
      )}
    </span>
  );
}
