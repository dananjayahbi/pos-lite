import { describe, expect, it } from 'vitest';

import {
  deliveryTabCounts,
  parseDeliveryView,
  resolveTabStatuses,
} from '@/components/orders/deliveryTabs';

describe('parseDeliveryView', () => {
  it('defaults to the Dispatch Queue tab', () => {
    expect(parseDeliveryView(null, null)).toEqual({ tab: 'queue', selection: 'queue' });
    expect(parseDeliveryView('queue', null)).toEqual({ tab: 'queue', selection: 'queue' });
  });

  it('opens All Deliveries with all statuses for tab=all', () => {
    expect(parseDeliveryView('all', null)).toEqual({ tab: 'all', selection: null });
    expect(parseDeliveryView('all', 'all')).toEqual({ tab: 'all', selection: null });
  });

  it('opens All Deliveries with the selected status from a URL', () => {
    expect(parseDeliveryView('all', 'DELIVERED')).toEqual({
      tab: 'all',
      selection: 'DELIVERED',
    });
    expect(parseDeliveryView(null, 'FAILED')).toEqual({
      tab: 'all',
      selection: 'FAILED',
    });
  });

  it('keeps old status=all and status=queue links working', () => {
    expect(parseDeliveryView(null, 'all')).toEqual({ tab: 'all', selection: null });
    expect(parseDeliveryView(null, 'queue')).toEqual({ tab: 'queue', selection: 'queue' });
  });

  it('lets an explicit tab win over a conflicting status param', () => {
    expect(parseDeliveryView('queue', 'DELIVERED')).toEqual({
      tab: 'queue',
      selection: 'queue',
    });
    expect(parseDeliveryView('all', 'queue')).toEqual({ tab: 'all', selection: null });
  });

  it('falls back to the queue for unknown params', () => {
    expect(parseDeliveryView('bogus', null)).toEqual({ tab: 'queue', selection: 'queue' });
    expect(parseDeliveryView(null, 'NOT_A_STATUS')).toEqual({
      tab: 'queue',
      selection: 'queue',
    });
  });
});

describe('resolveTabStatuses', () => {
  it('always requests the queue statuses on the Dispatch Queue tab', () => {
    expect(resolveTabStatuses('queue', 'queue')).toEqual(['PLACED', 'PENDING_DISPATCH']);
    expect(resolveTabStatuses('queue', 'DELIVERED')).toEqual(['PLACED', 'PENDING_DISPATCH']);
  });

  it('requests all deliveries or the chosen dropdown status on All Deliveries', () => {
    expect(resolveTabStatuses('all', null)).toBeNull();
    expect(resolveTabStatuses('all', 'queue')).toBeNull();
    expect(resolveTabStatuses('all', 'DELIVERED')).toEqual(['DELIVERED']);
  });
});

describe('deliveryTabCounts', () => {
  it('adds PLACED and PENDING_DISPATCH for the queue and all statuses for all', () => {
    expect(
      deliveryTabCounts({ PLACED: 4, PENDING_DISPATCH: 6, DELIVERED: 17, CANCELED: 5 }),
    ).toEqual({ queue: 10, all: 32 });
  });

  it('returns undefined when counts are not loaded yet', () => {
    expect(deliveryTabCounts(undefined)).toEqual({ queue: undefined, all: undefined });
  });
});
