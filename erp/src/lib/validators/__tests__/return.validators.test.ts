import { describe, expect, it } from 'vitest';

import { ReturnCreateSchema } from '@/lib/validators/return.validators';

const base = {
  originalSaleId: 'sale-1',
  lines: [{ saleLineId: 'line-1', variantId: 'variant-1', quantity: 1 }],
  restockItems: true,
  reason: 'Customer changed mind',
};

describe('ReturnCreateSchema - account refunds and exchange', () => {
  it('accepts an account refund to a bank account without a card reference', () => {
    const parsed = ReturnCreateSchema.safeParse({
      ...base,
      refundMethod: 'CARD_REVERSAL',
      refundAccountId: 'bank-account-1',
    });
    expect(parsed.success).toBe(true);
  });

  it('accepts an exchange return without an account or reference', () => {
    const parsed = ReturnCreateSchema.safeParse({
      ...base,
      refundMethod: 'EXCHANGE',
    });
    expect(parsed.success).toBe(true);
  });

  it('still requires a reference for legacy card reversals without an account', () => {
    const parsed = ReturnCreateSchema.safeParse({
      ...base,
      refundMethod: 'CARD_REVERSAL',
    });
    expect(parsed.success).toBe(false);
    if (!parsed.success) {
      expect(parsed.error.issues.some((issue) => issue.path.includes('cardReversalReference'))).toBe(
        true,
      );
    }
  });
});
