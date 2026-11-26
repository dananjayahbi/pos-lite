/**
 * ARGUS #1119 - return notification copy.
 *
 * The producer stores only "a return was processed ... via cash"; the refunded
 * amount lives on the linked `Return` row and is joined at read time, so both
 * old and new alerts show what was actually refunded. Kept free of Prisma
 * imports so the API and both notification surfaces share the wording.
 */

import { formatSignedRupee } from '@/lib/format';

const REFUND_METHOD_LABELS: Record<string, string> = {
  CASH: 'cash',
  CARD_REVERSAL: 'card reversal',
  STORE_CREDIT: 'store credit',
  EXCHANGE: 'exchange',
};

/** Human label for `Return.refundMethod` ("card reversal", "store credit", …). */
export function refundMethodLabel(method?: string | null): string | null {
  if (!method) return null;
  return REFUND_METHOD_LABELS[method] ?? method.replaceAll('_', ' ').toLowerCase();
}

export interface RelatedReturnAlert {
  id: string;
  refundAmount: number | string;
  refundMethod: string;
  originalSaleId?: string | null;
}

/**
 * `Rs. 1,234.00 refunded via cash for sale #A1B2C3D4.`
 * Falls back to the method alone when the amount is missing.
 */
export function buildReturnProcessedCopy(relatedReturn: RelatedReturnAlert): string {
  const method = refundMethodLabel(relatedReturn.refundMethod);
  const amount = Number(relatedReturn.refundAmount);
  const saleRef = relatedReturn.originalSaleId
    ? ` for sale #${relatedReturn.originalSaleId.slice(0, 8).toUpperCase()}`
    : '';

  const amountText = Number.isFinite(amount)
    ? `${formatSignedRupee(amount)} refunded`
    : 'Refund processed';

  return method ? `${amountText} via ${method}${saleRef}.` : `${amountText}${saleRef}.`;
}
