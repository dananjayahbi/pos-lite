import Decimal from 'decimal.js';

import { PaymentEntrySource } from '@/generated/prisma/client';
import type { PaymentLegMethod, ReturnRefundMethod } from '@/generated/prisma/client';
import { prisma } from '@/lib/prisma';
import { ApiError } from '@/lib/api/errors';
import { postLedgerEntries } from '@/lib/services/paymentAccount.service';
import type { TxClient } from '@/lib/services/inventory.service';

/**
 * Route sale money into payment accounts.
 *
 * Every completed sale must land in an account, mirroring how the business
 * actually holds the money:
 *
 *   CASH          → the Cash account
 *   CARD          → the card/bank acquirer account
 *   BANK_TRANSFER → the bank account
 *   LANKAQR       → the QR/gateway account
 *   SPLIT         → cash portion to Cash, digital portion to the digital account
 *   NONE (zero)   → nothing to collect, no entries
 *
 * The account for each method is resolved per tenant from the settings stored
 * on the account itself rather than hard-coded ids, so a tenant that renames or
 * adds accounts keeps working. Resolution order:
 *
 *   1. `preferredAccountId` passed by the caller (operator picked one)
 *   2. the tenant's default account for that method (`isDefault`)
 *   3. the first ACTIVE account matching the method's expected type
 *
 * A missing or mismatched account is a hard error: silently posting a card
 * payment into the cash drawer made the account balances lie. The message names
 * exactly what to create or fix.
 */

/** Which account type each tender method should look for. */
const METHOD_ACCOUNT_TYPE = {
  CASH: 'CASH',
  CARD: 'CREDIT_CARD',
  BANK_TRANSFER: 'BANK',
  LANKAQR: 'PAYMENT_GATEWAY',
  COD: 'COURIER',
} as const;

const METHOD_ACCOUNT_LABEL: Record<keyof typeof METHOD_ACCOUNT_TYPE, string> = {
  CASH: 'cash',
  CARD: 'card',
  BANK_TRANSFER: 'bank transfer',
  LANKAQR: 'LankaQR',
  COD: 'COD',
};

type TenderMethod = keyof typeof METHOD_ACCOUNT_TYPE;
type AccountLookup = Pick<TxClient, 'paymentAccount'>;

export interface SaleAccountLeg {
  method: TenderMethod;
  amount: Decimal | number | string;
  /** Exact account chosen/assigned for this leg (tenant payment method). */
  accountId?: string | undefined;
  /** Set when the leg came from a tenant payment method option. */
  paymentMethodOptionId?: string | undefined;
  paymentMethodName?: string | undefined;
}

interface ResolveOptions {
  tenantId: string;
  method: TenderMethod;
  preferredAccountId?: string | undefined;
  /** Transaction client, so resolution and posting see the same snapshot. */
  client?: AccountLookup | undefined;
}

/**
 * Resolve an active, non-petty-cash account of a given type. Used by sale
 * tenders and by payment flows that are not sales (PayHere gateway, courier COD
 * settlements).
 */
export async function resolveAccountForType({
  tenantId,
  expectedType,
  label,
  preferredAccountId,
  client = prisma,
}: {
  tenantId: string;
  expectedType: 'CASH' | 'BANK' | 'PAYMENT_GATEWAY' | 'COURIER' | 'WALLET' | 'CREDIT_CARD';
  label: string;
  preferredAccountId?: string | undefined;
  client?: AccountLookup | undefined;
}): Promise<string> {
  const saleable = { tenantId, status: 'ACTIVE', pettyCashFund: null } as const;

  if (preferredAccountId) {
    const preferred = await client.paymentAccount.findFirst({
      where: { tenantId, id: preferredAccountId },
      select: {
        id: true,
        name: true,
        type: true,
        status: true,
        pettyCashFund: { select: { id: true } },
      },
    });
    if (!preferred) {
      throw new ApiError(
        422,
        'PAYMENT_ACCOUNT_NOT_FOUND',
        'The selected payment account no longer exists. Pick another account.',
        { path: ['paymentAccountId'] },
      );
    }
    if (preferred.status !== 'ACTIVE') {
      throw new ApiError(
        422,
        'PAYMENT_ACCOUNT_CLOSED',
        `The selected account "${preferred.name}" is closed. Pick an active account.`,
        { path: ['paymentAccountId'] },
      );
    }
    if (preferred.pettyCashFund) {
      throw new ApiError(
        422,
        'PAYMENT_ACCOUNT_MISMATCH',
        `The selected account "${preferred.name}" is managed by Petty Cash and cannot receive this money.`,
        { path: ['paymentAccountId'] },
      );
    }
    if (preferred.type !== expectedType) {
      throw new ApiError(
        422,
        'PAYMENT_ACCOUNT_MISMATCH',
        `"${preferred.name}" is a ${preferred.type} account, but ${label} money must post to a ${expectedType} account.`,
        { path: ['paymentAccountId'] },
      );
    }
    return preferred.id;
  }

  const defaultAccount = await client.paymentAccount.findFirst({
    where: { ...saleable, type: expectedType, isDefault: true },
    orderBy: { createdAt: 'asc' },
    select: { id: true },
  });
  if (defaultAccount) return defaultAccount.id;

  const byType = await client.paymentAccount.findFirst({
    where: { ...saleable, type: expectedType },
    orderBy: { createdAt: 'asc' },
    select: { id: true },
  });
  if (byType) return byType.id;

  throw new ApiError(
    422,
    'PAYMENT_ACCOUNT_REQUIRED',
    `No active ${label} payment account is configured. Add one under Payment Accounts (type ${expectedType}).`,
    { path: ['paymentAccountId'] },
  );
}

/**
 * Find the account a tender method should settle into. Throws a typed 422 when
 * the operator named an unusable account or the tenant has no account for the
 * method, so the sale never completes with untracked money.
 */
export async function resolveSaleAccountId({
  tenantId,
  method,
  preferredAccountId,
  client = prisma,
}: ResolveOptions): Promise<string> {
  return resolveAccountForType({
    tenantId,
    expectedType: METHOD_ACCOUNT_TYPE[method],
    label: METHOD_ACCOUNT_LABEL[method],
    ...(preferredAccountId !== undefined ? { preferredAccountId } : {}),
    client,
  });
}

/**
 * Post the ledger entries for a completed sale.
 *
 * Must be called inside the sale's transaction so the money and the sale commit
 * together. Returns the number of entries written.
 */
export async function postSaleToAccounts(
  tx: TxClient,
  tenantId: string,
  actorId: string,
  saleId: string,
  saleReference: string,
  legs: SaleAccountLeg[],
  preferredAccountIds: Partial<Record<TenderMethod, string | undefined>> = {},
): Promise<number> {
  const lines: Array<{
    accountId: string;
    source: PaymentEntrySource;
    sourceId: string;
    description: string;
    debit: number;
  }> = [];

  const resolved = new Map<TenderMethod, string>();

  for (const leg of legs) {
    const amount = new Decimal(leg.amount);
    if (amount.lessThanOrEqualTo(0)) continue;

    let accountId: string;
    const methodLabel = leg.paymentMethodName?.trim() || leg.method;
    if (leg.paymentMethodOptionId && leg.accountId) {
      // Already resolved/validated against the payment method mapping inside
      // the same sale transaction by the caller.
      accountId = leg.accountId;
    } else if (leg.accountId) {
      accountId = await resolveSaleAccountId({
        tenantId,
        method: leg.method,
        preferredAccountId: leg.accountId,
        client: tx,
      });
    } else {
      const cached = resolved.get(leg.method);
      if (cached) {
        accountId = cached;
      } else {
        accountId = await resolveSaleAccountId({
          tenantId,
          method: leg.method,
          preferredAccountId: preferredAccountIds[leg.method],
          client: tx,
        });
        resolved.set(leg.method, accountId);
      }
    }

    lines.push({
      accountId,
      source: PaymentEntrySource.SALE,
      sourceId: saleId,
      description: `Sale ${saleReference} (${methodLabel})`,
      debit: amount.toDecimalPlaces(2).toNumber(),
    });
  }

  if (lines.length === 0) return 0;

  await postLedgerEntries(tx, tenantId, actorId, lines);
  return lines.length;
}

/**
 * Reverse a sale's ledger impact (void / full refund).
 *
 * Credits each account the sale originally debited, using the same
 * `sourceId = saleId` linkage so the reversal pairs with the original entries.
 */
export async function reverseSaleAccounts(
  tx: TxClient,
  tenantId: string,
  actorId: string,
  saleId: string,
  saleReference: string,
): Promise<number> {
  const entries = await tx.paymentAccountEntry.findMany({
    where: {
      tenantId,
      sourceId: saleId,
      source: { in: [PaymentEntrySource.SALE, PaymentEntrySource.SALE_REFUND] },
    },
    select: { accountId: true, debit: true, credit: true },
  });

  const netByAccount = new Map<string, Decimal>();
  for (const entry of entries) {
    const net = new Decimal(entry.debit).minus(entry.credit);
    netByAccount.set(
      entry.accountId,
      (netByAccount.get(entry.accountId) ?? new Decimal(0)).plus(net),
    );
  }

  const reversals = Array.from(netByAccount.entries())
    .map(([accountId, net]) => {
      if (net.equals(0)) return null;
      return {
        accountId,
        source: PaymentEntrySource.SALE_REFUND,
        sourceId: saleId,
        description: `Reversal of sale ${saleReference}`,
        // Original debited -> now credit, and vice versa.
        ...(net.greaterThan(0)
          ? { credit: net.toDecimalPlaces(2).toNumber() }
          : { debit: net.abs().toDecimalPlaces(2).toNumber() }),
      };
    })
    .filter((line): line is NonNullable<typeof line> => line !== null);

  if (reversals.length === 0) return 0;

  await postLedgerEntries(tx, tenantId, actorId, reversals);
  return reversals.length;
}

/**
 * Split a sale's payment legs into the account legs to post.
 *
 * Kept separate from `postSaleToAccounts` so the mapping is unit-testable
 * without a database.
 */
export function buildSaleAccountLegs(input: {
  paymentMethod:
    | 'CASH'
    | 'CARD'
    | 'BANK_TRANSFER'
    | 'LANKAQR'
    | 'SPLIT'
    | 'COD'
    | 'NONE'
    | 'STORE_CREDIT'
    | 'EXCHANGE_CREDIT';
  totalAmount: Decimal | number | string;
  cardAmount?: Decimal | number | string | undefined;
  splitLegMethod?: 'CARD' | 'BANK_TRANSFER' | 'LANKAQR' | undefined;
}): SaleAccountLeg[] {
  const total = new Decimal(input.totalAmount);
  // NONE (zero-value), STORE_CREDIT and EXCHANGE_CREDIT collect no money into
  // an account: they settle against a customer balance / a linked return.
  if (
    total.lessThanOrEqualTo(0) ||
    input.paymentMethod === 'NONE' ||
    input.paymentMethod === 'STORE_CREDIT' ||
    input.paymentMethod === 'EXCHANGE_CREDIT'
  ) {
    return [];
  }

  switch (input.paymentMethod) {
    case 'CASH':
      return [{ method: 'CASH', amount: total }];
    case 'CARD':
      return [{ method: 'CARD', amount: total }];
    case 'BANK_TRANSFER':
      return [{ method: 'BANK_TRANSFER', amount: total }];
    case 'LANKAQR':
      return [{ method: 'LANKAQR', amount: total }];
    case 'COD':
      return [{ method: 'COD', amount: total }];
    case 'SPLIT': {
      const digital = new Decimal(input.cardAmount ?? 0);
      const cash = total.minus(digital);
      const legs: SaleAccountLeg[] = [];
      if (digital.greaterThan(0)) {
        legs.push({ method: input.splitLegMethod ?? 'CARD', amount: digital });
      }
      if (cash.greaterThan(0)) legs.push({ method: 'CASH', amount: cash });
      return legs;
    }
    default:
      return [];
  }
}

// ── Return refunds ───────────────────────────────────────────────────────────

/**
 * ARGUS #97 — which account leg a refund should credit.
 *
 * Sale money is debited into the account for its tender; a refund moves it the
 * other way, so the leg is credited. Cash refunds credit Cash; a card reversal
 * credits the card/gateway account that took the original digital tender.
 * Store credit and exchange move no account money (a customer balance / the
 * replacement sale settles them).
 */
export function buildReturnAccountLegs(input: {
  refundMethod: ReturnRefundMethod;
  refundAmount: Decimal | number | string;
  /** Tenders collected on the original sale (`Payment` legs). */
  originalTenders: Iterable<PaymentLegMethod>;
}): SaleAccountLeg[] {
  const amount = new Decimal(input.refundAmount);
  if (amount.lessThanOrEqualTo(0)) return [];

  if (input.refundMethod === 'STORE_CREDIT' || input.refundMethod === 'EXCHANGE') {
    return [];
  }

  const tenders = new Set(input.originalTenders);

  if (input.refundMethod === 'CASH') {
    // Guarded by ARGUS #96 in the service; returning [] here keeps the ledger
    // truthful for historical records that bypassed the rule.
    return tenders.has('CASH') ? [{ method: 'CASH', amount }] : [];
  }

  // CARD_REVERSAL — return through the digital account the sale actually used.
  const digitalTender: TenderMethod | null = tenders.has('CARD')
    ? 'CARD'
    : tenders.has('BANK_TRANSFER')
      ? 'BANK_TRANSFER'
      : tenders.has('LANKAQR')
        ? 'LANKAQR'
        : null;

  return digitalTender ? [{ method: digitalTender, amount }] : [];
}

/**
 * Post the refund leg for a completed return.
 *
 * Must be called inside the return's transaction so the return row and the
 * money movement commit together. When the tenant has no eligible account the
 * entry is skipped, mirroring sales — accounting must never block a refund.
 */
export async function postReturnRefundToAccounts(
  tx: TxClient,
  tenantId: string,
  actorId: string,
  returnId: string,
  returnReference: string,
  legs: SaleAccountLeg[],
): Promise<number> {
  const lines: Array<{
    accountId: string;
    source: PaymentEntrySource;
    sourceId: string;
    description: string;
    credit: number;
  }> = [];

  const resolved = new Map<TenderMethod, string>();

  for (const leg of legs) {
    const amount = new Decimal(leg.amount);
    if (amount.lessThanOrEqualTo(0)) continue;

    let accountId: string;
    if (leg.accountId) {
      // Exact original sale account resolved by the return service.
      accountId = leg.accountId;
    } else {
      accountId = resolved.get(leg.method) ?? '';
      if (!accountId) {
        accountId = await resolveSaleAccountId({ tenantId, method: leg.method, client: tx });
        resolved.set(leg.method, accountId);
      }
    }

    lines.push({
      accountId,
      source: PaymentEntrySource.SALE_REFUND,
      sourceId: returnId,
      description: `Refund ${returnReference} (${leg.paymentMethodName?.trim() || leg.method})`,
      credit: amount.toDecimalPlaces(2).toNumber(),
    });
  }

  if (lines.length === 0) return 0;

  await postLedgerEntries(tx, tenantId, actorId, lines);
  return lines.length;
}
