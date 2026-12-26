import { describe, expect, it, vi } from 'vitest';

import {
  isTransientDeliveryReadError,
  withDeliveryReadRetry,
} from '@/lib/delivery/readback.core';

function dbError(code: string): Error & { code: string } {
  return Object.assign(new Error(`database error ${code}`), { code });
}

describe('isTransientDeliveryReadError', () => {
  it('recognises connection and timeout errors that are safe to retry for reads', () => {
    expect(isTransientDeliveryReadError(dbError('P1008'))).toBe(true);
    expect(isTransientDeliveryReadError(dbError('P1017'))).toBe(true);
    expect(isTransientDeliveryReadError(dbError('P2024'))).toBe(true);
  });

  it('never treats business or constraint errors as transient', () => {
    expect(isTransientDeliveryReadError(dbError('P2002'))).toBe(false);
    expect(isTransientDeliveryReadError(new Error('DELIVERY_NOT_FOUND'))).toBe(false);
    expect(isTransientDeliveryReadError(null)).toBe(false);
    expect(isTransientDeliveryReadError({ code: 1008 })).toBe(false);
  });
});

describe('withDeliveryReadRetry', () => {
  it('returns a successful first read without retrying', async () => {
    const read = vi.fn().mockResolvedValue({ id: 'delivery-1' });
    await expect(withDeliveryReadRetry(read, 0)).resolves.toEqual({ id: 'delivery-1' });
    expect(read).toHaveBeenCalledTimes(1);
  });

  it('retries a P1008 read timeout once and returns the recovered snapshot', async () => {
    const read = vi
      .fn()
      .mockRejectedValueOnce(dbError('P1008'))
      .mockResolvedValueOnce({ id: 'delivery-1', status: 'DISPATCHED' });
    await expect(withDeliveryReadRetry(read, 0)).resolves.toEqual({
      id: 'delivery-1',
      status: 'DISPATCHED',
    });
    expect(read).toHaveBeenCalledTimes(2);
  });

  it('does not retry non-transient errors', async () => {
    const read = vi.fn().mockRejectedValue(dbError('P2002'));
    await expect(withDeliveryReadRetry(read, 0)).rejects.toMatchObject({ code: 'P2002' });
    expect(read).toHaveBeenCalledTimes(1);
  });

  it('surfaces the failure after the single retry also times out', async () => {
    const read = vi.fn().mockRejectedValue(dbError('P1008'));
    await expect(withDeliveryReadRetry(read, 0)).rejects.toMatchObject({ code: 'P1008' });
    expect(read).toHaveBeenCalledTimes(2);
  });
});
