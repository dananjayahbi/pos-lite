import { ApiError } from '@/lib/api/errors';

/** Raw fields needed to validate and present an exchange credit lookup. */
export interface ExchangeCreditSource {
  id: string;
  status: string;
  refundMethod: string;
  refundAmount: { toString(): string } | string | number;
  createdAt: Date | string;
  originalSaleId: string;
  originalCustomerId: string | null;
  originalCustomerName: string | null;
  linkedSaleCount: number;
}

export interface OpenExchangeCredit {
  id: string;
  ref: string;
  refundAmount: string;
  originalSaleId: string;
  originalSaleRef: string;
  customerId: string | null;
  customerName: string | null;
  createdAt: string;
}

/**
 * Only a completed EXCHANGE return that has not funded a replacement sale
 * carries spendable credit. A return that belongs to a customer can only be
 * applied when that same customer is selected on the sale.
 */
export function assertExchangeCreditUsable(
  source: Pick<
    ExchangeCreditSource,
    'status' | 'refundMethod' | 'originalCustomerId' | 'originalCustomerName' | 'linkedSaleCount'
  >,
  options: { customerId?: string | undefined } = {},
): void {
  if (source.status !== 'COMPLETED') {
    throw new ApiError(
      400,
      'RETURN_NOT_COMPLETED',
      'Only a completed return can be used as exchange credit.',
    );
  }
  if (source.refundMethod !== 'EXCHANGE') {
    throw new ApiError(
      400,
      'RETURN_NOT_EXCHANGE',
      'This return is not an exchange return, so it has no exchange credit to apply.',
    );
  }
  if (source.linkedSaleCount > 0) {
    throw new ApiError(
      409,
      'RETURN_ALREADY_LINKED',
      'This exchange credit has already been used on a sale.',
    );
  }
  if (source.originalCustomerId && source.originalCustomerId !== (options.customerId ?? null)) {
    throw new ApiError(
      422,
      'EXCHANGE_CUSTOMER_MISMATCH',
      source.originalCustomerName
        ? `This exchange credit belongs to customer ${source.originalCustomerName}. Select the same customer to use it.`
        : 'This exchange credit belongs to a different customer. Select the original customer to use it.',
    );
  }
}

export function toOpenExchangeCredit(source: ExchangeCreditSource): OpenExchangeCredit {
  return {
    id: source.id,
    ref: source.id.slice(0, 8).toUpperCase(),
    refundAmount: source.refundAmount.toString(),
    originalSaleId: source.originalSaleId,
    originalSaleRef: source.originalSaleId.slice(0, 8).toUpperCase(),
    customerId: source.originalCustomerId,
    customerName: source.originalCustomerName,
    createdAt:
      source.createdAt instanceof Date
        ? source.createdAt.toISOString()
        : new Date(source.createdAt).toISOString(),
  };
}
