import { z } from 'zod';
import { isValidQuantityForUnit, quantityValidationMessage } from '@/lib/units/quantity.core';

const POStatusEnum = {
  DRAFT: 'DRAFT',
  SENT: 'SENT',
  PARTIALLY_RECEIVED: 'PARTIALLY_RECEIVED',
  RECEIVED: 'RECEIVED',
  CANCELLED: 'CANCELLED',
} as const;

export const POLineTypeSchema = z.enum(['PRODUCT', 'RAW_MATERIAL']);

const MAX_PRODUCT_PO_QTY = 2_147_483_647;
const MAX_RAW_MATERIAL_PO_QTY = 1_000_000_000;

export const CreatePOLineSchema = z
  .object({
    lineType: POLineTypeSchema.optional(),
    variantId: z.string().optional(),
    rawMaterialId: z.string().optional(),
    orderedQty: z.number().positive('Quantity must be at least 1'),
    expectedCostPrice: z.number().min(0, 'Cost price must be non-negative'),
  })
  .superRefine((line, ctx) => {
    if (line.lineType === 'RAW_MATERIAL') {
      if (!line.rawMaterialId) {
        ctx.addIssue({
          code: 'custom',
          path: ['rawMaterialId'],
          message: 'Raw material is required',
        });
      }
      if (line.orderedQty > MAX_RAW_MATERIAL_PO_QTY) {
        ctx.addIssue({
          code: 'custom',
          path: ['orderedQty'],
          message: 'Quantity is too large',
        });
      }
      return;
    }

    if (!line.variantId) {
      ctx.addIssue({
        code: 'custom',
        path: ['variantId'],
        message: 'Variant is required',
      });
    }
    if (
      !isValidQuantityForUnit(line.orderedQty, true, { positive: true }) ||
      line.orderedQty > MAX_PRODUCT_PO_QTY
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['orderedQty'],
        message: 'Quantity must be greater than 0 with up to 4 decimal places',
      });
    }
  });

/**
 * A date the operator picked, as an ISO string or `yyyy-mm-dd`.
 *
 * Deliberately NOT `.transform()`ed into a `Date`: these schemas feed
 * `zodResolver` in the create form, and a transform makes zod's input and
 * output types diverge, which react-hook-form cannot reconcile. The service
 * converts with `new Date(...)` — nothing ever persists the raw string.
 */
const PODateSchema = z
  .string()
  .refine((value) => !Number.isNaN(new Date(value).getTime()), { message: 'Invalid date' });

const DiscountTypeSchema = z.nativeEnum({ PERCENTAGE: 'PERCENTAGE', FIXED: 'FIXED' } as const, {
  error: 'Invalid discount type',
});

/**
 * Reference numbers are printed on the PO and quoted to suppliers, so they stay
 * printable and short. Left blank the API generates `PO-YYYYMM-####`.
 */
export const POReferenceSchema = z
  .string()
  .trim()
  .min(3, 'Reference must be at least 3 characters')
  .max(40, 'Reference must be at most 40 characters')
  .regex(/^[A-Za-z0-9][A-Za-z0-9/_-]*$/, 'Use letters, digits, /, _ or - only');

export const CreatePOSchema = z.object({
  supplierId: z.string().min(1, 'Supplier is required'),
  lines: z.array(CreatePOLineSchema).min(1, 'At least one line is required'),
  // Optional: generated per tenant/month when omitted.
  referenceNo: POReferenceSchema.optional(),
  // Defaults to today; lets a manager backdate a PO.
  orderDate: PODateSchema.optional(),
  expectedDeliveryDate: z.string().optional(),
  notes: z.string().max(1000).optional(),
  discountType: DiscountTypeSchema.nullable().optional(),
  discountValue: z.number().min(0, 'Discount cannot be negative').optional(),
  // 10 / 30 day terms, or null for immediate payment.
  paymentTermDays: z.int().min(0).max(365).nullable().optional(),
  paymentMethodOptionId: z.string().min(1).nullable().optional(),
  paymentAccountId: z.string().min(1).nullable().optional(),
  // Save-as-draft vs send-immediately.
  status: z.enum(['DRAFT', 'SENT']).optional(),
});

/** Only the financially-inert, still-editable fields of a DRAFT/SENT PO. */
export const UpdatePOSchema = z
  .object({
    referenceNo: POReferenceSchema.optional(),
    orderDate: PODateSchema.optional(),
    expectedDeliveryDate: z.string().nullable().optional(),
    notes: z.string().max(1000).nullable().optional(),
    discountType: DiscountTypeSchema.nullable().optional(),
    discountValue: z.number().min(0).optional(),
    paymentTermDays: z.int().min(0).max(365).nullable().optional(),
    paymentMethodOptionId: z.string().min(1).nullable().optional(),
    paymentAccountId: z.string().min(1).nullable().optional(),
    lines: z.array(CreatePOLineSchema).min(1).optional(),
  })
  .refine((value) => Object.keys(value).length > 0, {
    message: 'At least one field must be provided',
  });

/**
 * Pay a PO from a payment account. `paymentAccountId` must reference an ACTIVE
 * account; the service checks balance and posts the ledger entry.
 */
export const PayPurchaseOrderSchema = z.object({
  paymentAccountId: z.string().min(1, 'Payment account is required'),
  amount: z.number().positive('Amount must be greater than zero'),
  paidAt: PODateSchema.optional(),
  reference: z.string().trim().max(80).optional(),
  note: z.string().trim().max(300).optional(),
});

export const ReceivePOLineSchema = z.object({
  lineId: z.string().min(1, 'Line ID is required'),
  // Raw material quantities are decimal; the service still enforces whole
  // numbers for product lines after it resolves the line type.
  receivedQty: z
    .number()
    .refine((value) => isValidQuantityForUnit(value, true, { positive: true }), {
      message: quantityValidationMessage(true, 'Received quantity'),
    })
    .max(MAX_RAW_MATERIAL_PO_QTY, 'Received quantity is too large'),
  actualCostPrice: z.number().min(0).optional(),
  batchNumber: z.string().trim().min(1).optional(),
  expiryDate: z.string().datetime().optional(),
});

export const ReceivePOLinesSchema = z.object({
  receivedLines: z.array(ReceivePOLineSchema).min(1, 'At least one line must be received'),
});

export const UpdatePOStatusSchema = z.object({
  status: z.nativeEnum(POStatusEnum, { error: 'Invalid status' }),
});

export type CreatePOInput = z.infer<typeof CreatePOSchema>;
export type UpdatePOInput = z.infer<typeof UpdatePOSchema>;
export type PayPurchaseOrderInput = z.infer<typeof PayPurchaseOrderSchema>;
export type ReceivePOLinesInput = z.infer<typeof ReceivePOLinesSchema>;
export type UpdatePOStatusInput = z.infer<typeof UpdatePOStatusSchema>;
