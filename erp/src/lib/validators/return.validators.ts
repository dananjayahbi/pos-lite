import { z } from 'zod';
import { ReturnRefundMethod } from '@/generated/prisma/client';
import { isValidQuantityForUnit, quantityValidationMessage } from '@/lib/units/quantity.core';

const ReturnLineSchema = z.object({
  saleLineId: z.string().min(1),
  variantId: z.string().min(1),
  quantity: z
    .number()
    .refine((value) => isValidQuantityForUnit(value, true, { positive: true }), {
      message: quantityValidationMessage(true, 'Return quantity'),
    }),
});

export const ReturnCreateSchema = z.object({
  originalSaleId: z.string().min(1),
  lines: z.array(ReturnLineSchema).min(1),
  refundMethod: z.nativeEnum(ReturnRefundMethod, { error: 'Invalid refund method' }),
  // Legacy custom-gateway reversal option; new UI refunds through a chosen
  // payment account instead.
  refundPaymentMethodId: z.string().min(1).optional(),
  /** Chosen refund account (cash/bank/gateway). Allowed for any sale. */
  refundAccountId: z.string().min(1).optional(),
  restockItems: z.boolean().default(true),
  // A refund always needs a reason (ARGUS #102); a mistyped refund is reversed
  // through the controlled cancel endpoint, not by deleting the row.
  reason: z.string().trim().min(5, 'A reason of at least 5 characters is required').max(200),
  // Optional by design (ARGUS #95): the route fills in the signed-in
  // manager/owner. A non-manager holding an explicit `sale:refund` override
  // may legitimately refund without an authorizer, so the schema must accept
  // its absence; those rows render as "Not recorded".
  authorizedById: z.string().min(1).optional(),
  cardReversalReference: z.string().max(50).optional(),
}).superRefine((data, ctx) => {
  if (
    data.refundMethod === ReturnRefundMethod.CARD_REVERSAL &&
    !data.refundAccountId &&
    (!data.cardReversalReference || data.cardReversalReference.trim().length === 0)
  ) {
    ctx.addIssue({
      code: 'custom',
      path: ['cardReversalReference'],
      message: 'Reversal reference number is required for card reversals',
    });
  }
});

export type ReturnCreateInput = z.infer<typeof ReturnCreateSchema>;
