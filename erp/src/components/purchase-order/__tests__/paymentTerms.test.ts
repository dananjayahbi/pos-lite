import { describe, expect, it } from 'vitest';

import {
  DEFAULT_PAYMENT_TERM,
  paymentTermFromDays,
  resolvePaymentTerm,
} from '@/components/purchase-order/paymentTerms';

describe('purchase-order payment terms', () => {
  it('resolves immediate payment and the default 30-day term', () => {
    expect(resolvePaymentTerm({ immediate: true, amount: '', unit: 'days' })).toEqual({
      ok: true,
      days: null,
    });
    expect(resolvePaymentTerm(DEFAULT_PAYMENT_TERM)).toEqual({ ok: true, days: 30 });
  });

  it('resolves day terms from 0 to 365', () => {
    expect(resolvePaymentTerm({ immediate: false, amount: '15', unit: 'days' })).toEqual({
      ok: true,
      days: 15,
    });
    expect(resolvePaymentTerm({ immediate: false, amount: ' 45 ', unit: 'days' })).toEqual({
      ok: true,
      days: 45,
    });
    expect(resolvePaymentTerm({ immediate: false, amount: '0', unit: 'days' })).toEqual({
      ok: true,
      days: 0,
    });
    expect(resolvePaymentTerm({ immediate: false, amount: '365', unit: 'days' })).toEqual({
      ok: true,
      days: 365,
    });
  });

  it('resolves month terms to 30-day months from 1 to 12', () => {
    expect(resolvePaymentTerm({ immediate: false, amount: '1', unit: 'months' })).toEqual({
      ok: true,
      days: 30,
    });
    expect(resolvePaymentTerm({ immediate: false, amount: '2', unit: 'months' })).toEqual({
      ok: true,
      days: 60,
    });
    expect(resolvePaymentTerm({ immediate: false, amount: '12', unit: 'months' })).toEqual({
      ok: true,
      days: 360,
    });
  });

  it('rejects empty, fractional, and out-of-range terms per unit', () => {
    for (const value of [
      { immediate: false, amount: '', unit: 'days' as const },
      { immediate: false, amount: '1.5', unit: 'days' as const },
      { immediate: false, amount: '-2', unit: 'days' as const },
      { immediate: false, amount: '366', unit: 'days' as const },
      { immediate: false, amount: '0', unit: 'months' as const },
      { immediate: false, amount: '13', unit: 'months' as const },
    ]) {
      expect(resolvePaymentTerm(value).ok).toBe(false);
    }
  });

  it('seeds the edit form with months for whole 30-day multiples', () => {
    expect(paymentTermFromDays(45)).toEqual({ immediate: false, amount: '45', unit: 'days' });
    expect(paymentTermFromDays(60)).toEqual({ immediate: false, amount: '2', unit: 'months' });
    expect(paymentTermFromDays(0)).toEqual({ immediate: false, amount: '0', unit: 'days' });
    expect(paymentTermFromDays(null)).toEqual({ immediate: true, amount: '', unit: 'days' });
  });
});
