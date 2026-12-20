import { z } from 'zod';

import { PaymentAccountStatus, PaymentAccountType, PaymentEntrySource } from '@/generated/prisma/client';

/** Money input — accepts a number or a numeric string, rejects NaN/negatives. */
const money = z
  .union([z.number(), z.string()])
  .transform((value) => (typeof value === 'number' ? value : Number(value)))
  .refine((value) => Number.isFinite(value), { message: 'Amount must be a number' })
  .refine((value) => value >= 0, { message: 'Amount cannot be negative' });

const positiveMoney = money.refine((value) => value > 0, {
  message: 'Amount must be greater than zero',
});

const details = z
  .array(
    z.object({
      label: z.string().trim().max(60),
      value: z.string().trim().max(200),
    }),
  )
  .max(20)
  .optional();

/** `YYYY-MM-DD`, and a real calendar day (rejects `2026-02-31`). */
function isValidIsoDay(value: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return false;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const date = new Date(year, month - 1, day);
  return (
    date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day
  );
}

export const PaymentAccountTypeSchema = z.nativeEnum(PaymentAccountType);
export const PaymentAccountStatusSchema = z.nativeEnum(PaymentAccountStatus);

export const CreatePaymentAccountSchema = z.object({
  name: z.string().trim().min(2, 'Name must be at least 2 characters').max(100),
  type: PaymentAccountTypeSchema,
  accountNumber: z.string().trim().max(60).optional(),
  openingBalance: money.default(0),
  // The account new sales of this type should settle into. Only one account per
  // (tenant, type) is kept default by the service.
  isDefault: z.boolean().optional(),
  // Provider fee (gateway/courier) used to post net settlements.
  feePercent: z.number().min(0).max(100).optional(),
  details: details,
  note: z.string().trim().max(500).optional(),
});

export const UpdatePaymentAccountSchema = z
  .object({
    name: z.string().trim().min(2).max(100).optional(),
    type: PaymentAccountTypeSchema.optional(),
    accountNumber: z.string().trim().max(60).nullable().optional(),
    isDefault: z.boolean().optional(),
    feePercent: z.number().min(0).max(100).optional(),
    details: details,
    note: z.string().trim().max(500).nullable().optional(),
  })
  .refine((value) => Object.keys(value).length > 0, {
    message: 'At least one field must be provided',
  });

/**
 * A date-only or ISO timestamp. Stored as a real `Date` so callers never
 * persist a string; mirrors `SaleDateSchema`'s behaviour. ARGUS #1258: the
 * balance and ledger only include past movements, so a future-dated entry would
 * post money that has not happened yet and permanently skew the account. The
 * entry date may be today but never a later Colombo calendar day.
 */
const COLOMBO_TZ = 'Asia/Colombo';

function colomboDateKey(value: Date): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: COLOMBO_TZ,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(value);
}

const EntryDateSchema = z
  .union([z.string(), z.date()])
  .transform((value) => (value instanceof Date ? value : new Date(value)))
  .refine((value) => !Number.isNaN(value.getTime()), { message: 'Invalid date' })
  .refine(
    (value) =>
      Number.isNaN(value.getTime()) ||
      colomboDateKey(value) <= colomboDateKey(new Date()),
    { message: 'Entry date cannot be in the future' },
  );

export const FundTransferSchema = z
  .object({
    fromAccountId: z.string().min(1),
    toAccountId: z.string().min(1),
    amount: positiveMoney,
    entryDate: EntryDateSchema.optional(),
    note: z.string().trim().max(300).optional(),
  })
  .refine((value) => value.fromAccountId !== value.toAccountId, {
    message: 'Source and destination accounts must differ',
    path: ['toAccountId'],
  });

export const DepositSchema = z.object({
  // Null/omitted = money entering the business from outside (owner's own cash),
  // in which case a counter-account is not required.
  fromAccountId: z.string().min(1).nullable().optional(),
  amount: positiveMoney,
  entryDate: EntryDateSchema.optional(),
  note: z.string().trim().max(300).optional(),
});

export const WithdrawalSchema = z.object({
  toAccountId: z.string().min(1).nullable().optional(),
  amount: positiveMoney,
  entryDate: EntryDateSchema.optional(),
  note: z.string().trim().max(300).optional(),
});

export const CloseAccountSchema = z.object({
  // Where the remaining balance should go. Required when balance != 0.
  transferToAccountId: z.string().min(1).nullable().optional(),
  note: z.string().trim().max(300).optional(),
});

export const PaymentAccountListQuerySchema = z.object({
  status: PaymentAccountStatusSchema.optional(),
  type: PaymentAccountTypeSchema.optional(),
  search: z.string().trim().max(100).optional(),
});

export const AccountBookQuerySchema = z
  .object({
    dateFrom: z.string().optional(),
    dateTo: z.string().optional(),
    // SALE_VOID is a derived display/filter source for void reversals, which
    // share the SALE_REFUND enum value in the database (ARGUS #430).
    source: z
      .union([z.nativeEnum(PaymentEntrySource), z.literal('SALE_VOID')])
      .optional(),
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(200).default(50),
  })
  // ARGUS #1259: reversed and malformed ranges used to reach the ledger as an
  // empty or all-time book. Reject them here so the route answers 400 and the
  // sheet can show the reason instead of a valid-looking empty statement.
  .superRefine((value, ctx) => {
    const from = value.dateFrom ?? '';
    const to = value.dateTo ?? '';
    if (from !== '' && !isValidIsoDay(from)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['dateFrom'],
        message: 'From date must be a valid YYYY-MM-DD date',
      });
    }
    if (to !== '' && !isValidIsoDay(to)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['dateTo'],
        message: 'To date must be a valid YYYY-MM-DD date',
      });
    }
    if (from !== '' && to !== '' && isValidIsoDay(from) && isValidIsoDay(to) && from > to) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['dateFrom'],
        message: 'From date must be on or before the To date',
      });
    }
  });

export type CreatePaymentAccountInput = z.infer<typeof CreatePaymentAccountSchema>;
export type UpdatePaymentAccountInput = z.infer<typeof UpdatePaymentAccountSchema>;
export type FundTransferInput = z.infer<typeof FundTransferSchema>;
export type DepositInput = z.infer<typeof DepositSchema>;
export type WithdrawalInput = z.infer<typeof WithdrawalSchema>;
export type CloseAccountInput = z.infer<typeof CloseAccountSchema>;
