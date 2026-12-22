import { describe, expect, it } from 'vitest';

import {
  markShiftClosedInListCache,
  type ShiftListCacheResponse,
} from '@/lib/shifts/shift-cache';

function buildList(): ShiftListCacheResponse {
  return {
    success: true,
    data: [
      { id: 'shift-open', status: 'OPEN', closedAt: null },
      { id: 'shift-old', status: 'CLOSED', closedAt: '2026-12-21T14:22:20.026Z' },
    ],
    meta: {
      page: 1,
      limit: 20,
      total: 2,
      totalPages: 1,
      statusCounts: { open: 1, closed: 1 },
    },
  };
}

describe('markShiftClosedInListCache', () => {
  it('marks the closed shift and updates open/closed counts immediately', () => {
    const next = markShiftClosedInListCache(buildList(), 'shift-open', {
      onlyOpen: false,
      wasOpen: true,
      closedAt: '2026-12-22T06:39:18.061Z',
    });

    expect(next?.data[0]).toMatchObject({
      id: 'shift-open',
      status: 'CLOSED',
      closedAt: '2026-12-22T06:39:18.061Z',
    });
    expect(next?.meta.statusCounts).toEqual({ open: 0, closed: 2 });
    expect(next?.meta.total).toBe(2);
  });

  it('removes the row and decrements totals when the OPEN filter is active', () => {
    const next = markShiftClosedInListCache(buildList(), 'shift-open', {
      onlyOpen: true,
      wasOpen: true,
    });

    expect(next?.data.map((row) => row.id)).toEqual(['shift-old']);
    expect(next?.meta.statusCounts).toEqual({ open: 0, closed: 2 });
    expect(next?.meta.total).toBe(1);
    expect(next?.meta.totalPages).toBe(1);
  });

  it('still decrements counts when the closed row is not on the current page', () => {
    const next = markShiftClosedInListCache(buildList(), 'shift-elsewhere', {
      onlyOpen: false,
      wasOpen: true,
    });

    expect(next?.data).toHaveLength(2);
    expect(next?.meta.statusCounts).toEqual({ open: 0, closed: 2 });
  });

  it('leaves the cache untouched for an undefined entry', () => {
    expect(
      markShiftClosedInListCache(undefined, 'shift-open', {
        onlyOpen: false,
        wasOpen: true,
      }),
    ).toBeUndefined();
  });
});
