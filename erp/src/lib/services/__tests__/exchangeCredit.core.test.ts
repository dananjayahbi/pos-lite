import { describe, expect, it } from 'vitest';

import { ApiError } from '@/lib/api/errors';
import {
  assertExchangeCreditUsable,
  toOpenExchangeCredit,
  type ExchangeCreditSource,
} from '@/lib/services/exchangeCredit.core';

function caught(fn: () => unknown): ApiError {
  try {
    fn();
  } catch (error) {
    expect(error).toBeInstanceOf(ApiError);
    return error as ApiError;
  }
  throw new Error('expected the call to throw');
}

const baseSource: ExchangeCreditSource = {
  id: 'cmxyl6jz0000abcd1234efgh',
  status: 'COMPLETED',
  refundMethod: 'EXCHANGE',
  refundAmount: { toString: () => '2207.26' },
  createdAt: new Date('2026-12-22T10:00:00.000Z'),
  originalSaleId: 'cmsale000000abcd1234efgh',
  originalCustomerId: null,
  originalCustomerName: null,
  linkedSaleCount: 0,
};

describe('exchange credit core', () => {
  it('builds the open-credit shape with uppercase 8-char references', () => {
    expect(toOpenExchangeCredit(baseSource)).toEqual({
      id: 'cmxyl6jz0000abcd1234efgh',
      ref: 'CMXYL6JZ',
      refundAmount: '2207.26',
      originalSaleId: 'cmsale000000abcd1234efgh',
      originalSaleRef: 'CMSALE00',
      customerId: null,
      customerName: null,
      createdAt: '2026-12-22T10:00:00.000Z',
    });
  });

  it('accepts a completed, unlinked exchange return for a guest sale', () => {
    expect(() => assertExchangeCreditUsable(baseSource)).not.toThrow();
    expect(() => assertExchangeCreditUsable(baseSource, { customerId: 'cust-1' })).not.toThrow();
  });

  it('requires the matching customer when the return belongs to one', () => {
    const customerSource = {
      ...baseSource,
      originalCustomerId: 'cust-1',
      originalCustomerName: 'Nimali Perera',
    };

    expect(() =>
      assertExchangeCreditUsable(customerSource, { customerId: 'cust-1' }),
    ).not.toThrow();

    const missing = caught(() => assertExchangeCreditUsable(customerSource));
    expect(missing.status).toBe(422);
    expect(missing.code).toBe('EXCHANGE_CUSTOMER_MISMATCH');
    expect(missing.message).toContain('Nimali Perera');

    const wrong = caught(() =>
      assertExchangeCreditUsable(customerSource, { customerId: 'cust-2' }),
    );
    expect(wrong.status).toBe(422);
    expect(wrong.code).toBe('EXCHANGE_CUSTOMER_MISMATCH');
  });

  it('rejects non-completed, non-exchange and already-used returns', () => {
    const notCompleted = caught(() =>
      assertExchangeCreditUsable({ ...baseSource, status: 'CANCELLED' }),
    );
    expect(notCompleted.status).toBe(400);
    expect(notCompleted.code).toBe('RETURN_NOT_COMPLETED');

    const notExchange = caught(() =>
      assertExchangeCreditUsable({ ...baseSource, refundMethod: 'CASH' }),
    );
    expect(notExchange.status).toBe(400);
    expect(notExchange.code).toBe('RETURN_NOT_EXCHANGE');

    const used = caught(() =>
      assertExchangeCreditUsable({ ...baseSource, linkedSaleCount: 1 }),
    );
    expect(used.status).toBe(409);
    expect(used.code).toBe('RETURN_ALREADY_LINKED');
  });
});
