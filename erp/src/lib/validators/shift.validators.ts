import { z } from 'zod';

export const OpenShiftSchema = z.object({
  openingFloat: z
    .number()
    .finite('Opening float must be a real amount')
    .min(0, 'Opening float must be non-negative')
    .max(10_000_000, 'Opening float is implausibly large'),
  autoClockIn: z.boolean().optional(),
});

export const CloseShiftSchema = z.object({
  closingCashCount: z
    .number()
    .finite('Closing cash count must be a real amount')
    .min(0, 'Closing cash count must be non-negative')
    // Sanity bound: a typo that adds a digit must not become the till count.
    .max(10_000_000, 'Closing cash count is implausibly large'),
  /** ARGUS #1137: resubmit after acknowledging a large discrepancy. */
  confirmDiscrepancy: z.boolean().optional(),
  notes: z.string().max(500).optional(),
});

export type OpenShiftInput = z.infer<typeof OpenShiftSchema>;
export type CloseShiftInput = z.infer<typeof CloseShiftSchema>;
