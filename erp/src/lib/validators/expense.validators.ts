import { z } from 'zod';

export const EXPENSE_CATEGORIES = [
  'RENT',
  'SALARIES',
  'UTILITIES',
  'ADVERTISING',
  'MAINTENANCE',
  'MISCELLANEOUS',
  'OTHER',
  'STAFF_MEALS',
  'TEA_SUGAR',
  'OFFICE_STATIONERY',
  'TRAVEL',
  'STAFF_COMMISSIONS',
] as const;

export const CreateExpenseSchema = z
  .object({
    category: z.enum(EXPENSE_CATEGORIES),
    amount: z.number().positive(),
    description: z.string().min(1).max(500),
    expenseDate: z.string().min(1),
    receiptImageUrl: z.string().url().optional(),
    // ARGUS #400: explicit null is how an edit clears a fund link. Omitting the
    // field still means "leave unchanged".
    pettyCashFundId: z.string().cuid().nullable().optional(),
    // Which payment account the money left. Required so every expense posts to
    // a real account; a linked petty-cash fund satisfies this through its own
    // account (the service resolves it before the guard runs).
    paymentAccountId: z.string().min(1).nullable().optional(),
    // M19-01 (D2): explicit manager approval to let a linked expense overdraw the
    // petty-cash fund. The route additionally checks the actor's permission.
    overdrawApproved: z.boolean().optional(),
  })
  .superRefine((data, ctx) => {
    if (!data.paymentAccountId && !data.pettyCashFundId) {
      ctx.addIssue({
        code: 'custom',
        path: ['paymentAccountId'],
        message: 'Select the payment account the money left',
      });
    }
  });

const UpdateExpenseBaseSchema = z.object({
  category: z.enum(EXPENSE_CATEGORIES).optional(),
  amount: z.number().positive().optional(),
  description: z.string().min(1).max(500).optional(),
  expenseDate: z.string().min(1).optional(),
  receiptImageUrl: z.string().url().optional(),
  pettyCashFundId: z.string().cuid().nullable().optional(),
  paymentAccountId: z.string().min(1).nullable().optional(),
  overdrawApproved: z.boolean().optional(),
});

export const UpdateExpenseSchema = UpdateExpenseBaseSchema;

export type CreateExpenseInput = z.infer<typeof CreateExpenseSchema>;
export type UpdateExpenseInput = z.infer<typeof UpdateExpenseSchema>;
