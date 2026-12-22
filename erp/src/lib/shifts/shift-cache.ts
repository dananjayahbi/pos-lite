export interface ShiftListCacheRow {
  id: string;
  status: 'OPEN' | 'CLOSED';
  closedAt: string | null;
}

export interface ShiftListCacheMeta {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
  statusCounts?: { open: number; closed: number } | undefined;
}

export interface ShiftListCacheResponse {
  success: boolean;
  data: ShiftListCacheRow[];
  meta: ShiftListCacheMeta;
}

/**
 * Optimistically mark a just-closed shift in any cached shifts list so the
 * Shifts hub updates on the same tick as the success toast, before the
 * background refetch answers. Returns the same object when the shift is not
 * present and there are no status counts to adjust.
 */
export function markShiftClosedInListCache<T extends ShiftListCacheResponse>(
  previous: T | undefined,
  closedShiftId: string,
  options: { onlyOpen: boolean; wasOpen: boolean; closedAt?: string | undefined },
): T | undefined {
  if (!previous || !Array.isArray(previous.data)) return previous;

  const row = previous.data.find((shift) => shift.id === closedShiftId);
  const wasOpen = row ? row.status === 'OPEN' : options.wasOpen;
  const closedAt = options.closedAt ?? new Date().toISOString();

  const data = options.onlyOpen
    ? previous.data.filter((shift) => shift.id !== closedShiftId)
    : previous.data.map((shift) =>
        shift.id === closedShiftId
          ? { ...shift, status: 'CLOSED' as const, closedAt: shift.closedAt ?? closedAt }
          : shift,
      );

  const statusCounts = previous.meta.statusCounts;
  const nextStatusCounts =
    wasOpen && statusCounts
      ? {
          open: Math.max(0, statusCounts.open - 1),
          closed: statusCounts.closed + 1,
        }
      : statusCounts;

  const removedFromOpenFilter = wasOpen && options.onlyOpen;
  const total = removedFromOpenFilter
    ? Math.max(0, previous.meta.total - 1)
    : previous.meta.total;
  const totalPages = removedFromOpenFilter
    ? Math.max(1, Math.ceil(total / Math.max(1, previous.meta.limit)))
    : previous.meta.totalPages;

  if (!row && !nextStatusCounts) return previous;

  return {
    ...previous,
    data,
    meta: {
      ...previous.meta,
      total,
      totalPages,
      ...(nextStatusCounts ? { statusCounts: nextStatusCounts } : {}),
    },
  } as T;
}
