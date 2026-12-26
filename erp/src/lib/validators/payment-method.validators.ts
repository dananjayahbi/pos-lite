import { z } from 'zod';

export const CUSTOM_PAYMENT_METHOD_BEHAVIORS = [
  'CARD',
  'BANK_TRANSFER',
  'DIGITAL_GATEWAY',
  'COD',
] as const;

export const PAYMENT_METHOD_BEHAVIORS = [
  'CASH',
  'CARD',
  'BANK_TRANSFER',
  'LANKAQR',
  'DIGITAL_GATEWAY',
  'COD',
] as const;

export const PAYMENT_METHOD_DIRECTIONS = ['INBOUND', 'OUTBOUND', 'BOTH'] as const;

export const PaymentMethodBehaviorSchema = z.enum(PAYMENT_METHOD_BEHAVIORS);
export const CustomPaymentMethodBehaviorSchema = z.enum(CUSTOM_PAYMENT_METHOD_BEHAVIORS);
export const PaymentMethodDirectionSchema = z.enum(PAYMENT_METHOD_DIRECTIONS);

const PaymentMethodAccountLinkSchema = z.object({
  accountId: z.string().min(1),
  isDefault: z.boolean().optional(),
});

export const CreatePaymentMethodOptionSchema = z.object({
  name: z.string().trim().min(2, 'Name must be at least 2 characters').max(80),
  behavior: CustomPaymentMethodBehaviorSchema,
  direction: PaymentMethodDirectionSchema.optional(),
  isActive: z.boolean().default(true),
  requiresReference: z.boolean().default(false),
  allowSplit: z.boolean().default(true),
  sortOrder: z.number().int().min(0).max(999).default(0),
  accounts: z.array(PaymentMethodAccountLinkSchema).max(50).optional(),
});

export const UpdatePaymentMethodOptionSchema = z
  .object({
    name: z.string().trim().min(2, 'Name must be at least 2 characters').max(80).optional(),
    behavior: CustomPaymentMethodBehaviorSchema.optional(),
    direction: PaymentMethodDirectionSchema.optional(),
    isActive: z.boolean().optional(),
    requiresReference: z.boolean().optional(),
    allowSplit: z.boolean().optional(),
    sortOrder: z.number().int().min(0).max(999).optional(),
    accounts: z.array(PaymentMethodAccountLinkSchema).max(50).optional(),
  })
  .refine((value) => Object.keys(value).length > 0, {
    message: 'At least one field must be provided',
  });

export type CreatePaymentMethodOptionInput = z.infer<typeof CreatePaymentMethodOptionSchema>;
export type UpdatePaymentMethodOptionInput = z.infer<typeof UpdatePaymentMethodOptionSchema>;
