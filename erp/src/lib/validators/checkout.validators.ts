import { z } from 'zod';
import { isValidQuantityForUnit } from '@/lib/units/quantity.core';

/**
 * Public checkout payload schema for website orders. This schema is used by the
 * public order-placement endpoint; it intentionally mirrors the required
 * `ShippingAddress` fields and basic order values.
 */
export const CheckoutLineSchema = z.object({
  productId: z.string().min(1),
  variantId: z.string().min(1),
  productName: z.string().max(200).optional(),
  sku: z.string().max(100).optional(),
  price: z.number().min(0),
  quantity: z
    .number()
    .max(999)
    .refine((value) => isValidQuantityForUnit(value, true, { positive: true }), {
      message: 'Quantity must be greater than 0 with up to 4 decimal places',
    }),
});

export const WebsiteCheckoutSchema = z.object({
  fullName: z.string().min(1, 'Name is required').max(120),
  phone: z
    .string()
    .min(7, 'Enter a valid phone number')
    .max(20)
    .regex(/^[0-9+\-\s()]+$/, 'Enter a valid phone number'),
  phone2: z.string().max(20).optional(),
  // PayHere requires a VALID email format on the checkout form (and HelaPay
  // payments fail outright without valid contact details), so it is captured
  // with the address. Optional here so non-card orders may omit it; the
  // CARD path requires it (see the route's payment-method refinement).
  email: z.string().email('Enter a valid email').max(120).optional(),
  addressLine1: z.string().min(1, 'Address is required').max(255),
  addressLine2: z.string().max(255).optional(),
  cityName: z.string().min(1, 'City is required').max(120),
  districtName: z.string().max(120).optional(),
  postalCode: z.string().max(20).optional(),
  itemCount: z
    .number()
    .max(9999)
    .refine((value) => isValidQuantityForUnit(value, true), {
      message: 'Item count must be a non-negative number with up to 4 decimal places',
    })
    .optional(),
  codAmount: z.number().min(0).optional(),
  totalWeightKg: z.number().min(0).optional(),
  notes: z.string().max(500).optional(),
  lines: z.array(CheckoutLineSchema).min(1, 'At least one line item is required').max(200),
  // Payment selection: COD (default) or CARD via PayHere.
  paymentMethod: z.enum(['COD', 'CARD']).default('COD'),
})
  // A card order is rejected by PayHere without a valid email, so require it
  // here rather than letting the customer reach the gateway and fail.
  .superRefine((value, ctx) => {
    if (value.paymentMethod === 'CARD' && !value.email) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['email'],
        message: 'Email is required for card payments',
      });
    }
  });

export type WebsiteCheckoutInput = z.infer<typeof WebsiteCheckoutSchema>;
