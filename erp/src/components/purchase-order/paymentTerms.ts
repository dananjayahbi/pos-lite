/**
 * Payment-term selection model for the purchase-order create/edit forms.
 *
 * The backend stores `paymentTermDays` as an integer (0-365) or `null` for
 * immediate payment. The form captures a whole number plus a days/months unit,
 * then resolves both to the stored day count so the due-date preview and the
 * saved value always agree.
 */

export type PaymentTermUnit = 'days' | 'months';

export interface PaymentTermValue {
  immediate: boolean;
  amount: string;
  unit: PaymentTermUnit;
}

export type ResolvedPaymentTerm =
  | { ok: true; days: number | null }
  | { ok: false; error: string };

export const DEFAULT_PAYMENT_TERM: PaymentTermValue = {
  immediate: false,
  amount: '30',
  unit: 'days',
};

/** Seed the edit form without turning a saved custom term into "Immediate". */
export function paymentTermFromDays(days: number | null): PaymentTermValue {
  if (days === null) {
    return { immediate: true, amount: '', unit: 'days' };
  }
  if (days > 0 && days % 30 === 0 && days / 30 <= 12) {
    return { immediate: false, amount: String(days / 30), unit: 'months' };
  }
  return { immediate: false, amount: String(days), unit: 'days' };
}

export function resolvePaymentTerm(value: PaymentTermValue): ResolvedPaymentTerm {
  if (value.immediate) {
    return { ok: true, days: null };
  }

  const amount = value.amount.trim();
  if (!amount) {
    return { ok: false, error: `Enter the payment term in ${value.unit}` };
  }
  if (!/^\d+$/.test(amount)) {
    return { ok: false, error: 'Use a whole number' };
  }
  const parsed = Number(amount);

  if (value.unit === 'months') {
    if (!Number.isInteger(parsed) || parsed < 1 || parsed > 12) {
      return { ok: false, error: 'Months must be between 1 and 12' };
    }
    return { ok: true, days: parsed * 30 };
  }

  if (!Number.isInteger(parsed) || parsed < 0 || parsed > 365) {
    return { ok: false, error: 'Days must be between 0 and 365' };
  }
  return { ok: true, days: parsed };
}
