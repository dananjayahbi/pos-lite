import Decimal from 'decimal.js';

import { prisma } from '@/lib/prisma';
import { ApiError } from '@/lib/api/errors';
import { AUDIT_ACTIONS, createAuditLogInTransaction } from '@/lib/services/audit.service';
import { evaluatePaymentAccountPolicy } from '@/lib/services/paymentAccountPolicy';
import {
  SALE_VOID_SOURCE,
  classifyLedgerSource,
  ledgerTotalPages,
  nextAccountBalance,
  type RefundSourceIds,
} from '@/lib/services/paymentAccountLedger.core';
import {
  PaymentAccountStatus,
  PaymentAccountType,
  PaymentEntrySource,
} from '@/generated/prisma/client';
import type { Prisma, PrismaClient } from '@/generated/prisma/client';
import type { TxClient } from '@/lib/services/inventory.service';
import { lockForUpdate } from '@/lib/api/race-guard';
import { resolveInclusiveDateRange } from '@/lib/api/inclusive-date-range';
import { syncSystemMethodMappingForAccount } from '@/lib/services/paymentMethod.service';
import { isAccountTypeAllowedForBehavior } from '@/lib/payments/payment-method-rules';
import type {
  CloseAccountInput,
  CreatePaymentAccountInput,
  DepositInput,
  FundTransferInput,
  UpdatePaymentAccountInput,
  WithdrawalInput,
} from '@/lib/validators/paymentAccount.validators';

/**
 * Payment accounts — the ledger every money movement passes through.
 *
 * Design notes
 * ------------
 * - `PaymentAccount.balance` is a CACHE. `PaymentAccountEntry` is the truth.
 *   Every mutation posts entries and rewrites the cache inside one
 *   transaction, so a crash can never leave the two disagreeing.
 * - Debit increases, credit decreases (the convention the account book shows
 *   as `Debit | Credit | Balance`).
 * - A transfer produces TWO entries sharing a `transferGroupId`; a settlement
 *   across several accounts shares one too, so an accountant can read the
 *   whole movement back as a unit.
 * - Accounts are never deleted while they hold history — they are CLOSED, and
 *   their remaining balance is swept to a destination account first.
 */

type Tx = TxClient | PrismaClient | Prisma.TransactionClient;

interface LedgerLine {
  accountId: string;
  source: PaymentEntrySource;
  description: string;
  /** Money INTO the account. Mutually exclusive with `credit`. */
  debit?: Decimal | number | string;
  /** Money OUT of the account. Mutually exclusive with `debit`. */
  credit?: Decimal | number | string;
  sourceId?: string | undefined;
  transferGroupId?: string | undefined;
  entryDate?: Date | undefined;
}

function dec(value: Decimal | number | string | undefined): Decimal {
  if (value === undefined) return new Decimal(0);
  return new Decimal(value);
}

function toMoney(value: Decimal): number {
  return value.toDecimalPlaces(2).toNumber();
}

function makeGroupId(): string {
  return `pg_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
}

function assertPaymentAccountPolicy(
  input: Parameters<typeof evaluatePaymentAccountPolicy>[0],
): void {
  const decision = evaluatePaymentAccountPolicy(input);
  if (!decision.allowed) {
    throw new ApiError(403, 'FORBIDDEN', decision.reason ?? 'Owner approval is required');
  }
}

/**
 * Resolve which SALE_REFUND sourceIds belong to returns vs sales so void
 * reversals can be labelled/filtered separately (ARGUS #430). Only distinct
 * ids present in the same ledger window are queried.
 */
async function resolveRefundSourceIds(
  tenantId: string,
  baseWhere: Prisma.PaymentAccountEntryWhereInput,
): Promise<RefundSourceIds> {
  const rows = await prisma.paymentAccountEntry.findMany({
    where: { ...baseWhere, source: PaymentEntrySource.SALE_REFUND },
    select: { sourceId: true },
    distinct: ['sourceId'],
  });
  const sourceIds = Array.from(
    new Set(rows.map((row) => row.sourceId).filter((id): id is string => Boolean(id))),
  );

  if (sourceIds.length === 0) {
    return { returnIds: new Set(), saleIds: new Set() };
  }

  const [returns, sales] = await Promise.all([
    prisma.return.findMany({
      where: { tenantId, id: { in: sourceIds } },
      select: { id: true },
    }),
    prisma.sale.findMany({
      where: { tenantId, id: { in: sourceIds } },
      select: { id: true },
    }),
  ]);

  return {
    returnIds: new Set(returns.map((row) => row.id)),
    saleIds: new Set(sales.map((row) => row.id)),
  };
}

function applyLedgerSourceFilter(
  where: Prisma.PaymentAccountEntryWhereInput,
  source: string | undefined,
  ids: RefundSourceIds,
): void {
  if (!source) return;

  if (source === SALE_VOID_SOURCE) {
    where.source = PaymentEntrySource.SALE_REFUND;
    where.sourceId = { in: Array.from(ids.saleIds) };
    return;
  }

  if (source === 'SALE_REFUND') {
    where.source = PaymentEntrySource.SALE_REFUND;
    // Everything not tied to a sale: return refunds, cancelled-return
    // reversals and legacy null ids. This excludes every void reversal.
    if (ids.saleIds.size > 0) {
      where.NOT = { sourceId: { in: Array.from(ids.saleIds) } };
    }
    return;
  }

  where.source = source as PaymentEntrySource;
}

// ── Ledger primitives ────────────────────────────────────────────────────────

/**
 * Append ledger lines and rewrite each affected account's cached balance.
 *
 * MUST be called inside a transaction — the caller owns atomicity, because the
 * business operation that caused the movement (a sale, a PO payment) has to
 * commit or roll back with the money.
 */
export async function postLedgerEntries(
  tx: Tx,
  tenantId: string,
  createdById: string,
  lines: LedgerLine[],
  options: { allowPettyCashAccount?: boolean } = {},
): Promise<void> {
  if (lines.length === 0) return;

  const accountIds = Array.from(new Set(lines.map((line) => line.accountId)));

  // Serialize ledger postings per account: without the lock two concurrent
  // movements read the same cached balance, both pass their checks and both
  // write the same next balance (lost update / negative balance). Sorted ids
  // keep multi-account postings deadlock-free (ARGUS #425).
  for (const accountId of [...accountIds].sort()) {
    await lockForUpdate(tx, 'payment_accounts', '"id" = $1', [accountId]);
  }

  const accounts = await tx.paymentAccount.findMany({
    where: { id: { in: accountIds }, tenantId },
    select: {
      id: true,
      status: true,
      balance: true,
      name: true,
      pettyCashFund: { select: { id: true } },
    },
  });

  if (accounts.length !== accountIds.length) {
    throw new ApiError(404, 'NOT_FOUND', 'One or more payment accounts were not found');
  }

  const closed = accounts.filter((account) => account.status !== PaymentAccountStatus.ACTIVE);
  if (closed.length > 0) {
    throw new ApiError(409, 'CONFLICT',
      `Account "${closed[0]!.name}" is closed and cannot take new entries`,
    );
  }

  // The petty-cash account's balance is owned by the fund service so a stale
  // direct movement can never desynchronise the two balances. The top-up and
  // linked-expense paths opt in explicitly.
  if (!options.allowPettyCashAccount) {
    const managed = accounts.filter((account) => account.pettyCashFund !== null);
    if (managed.length > 0) {
      throw new ApiError(
        409,
        'CONFLICT',
        `Account "${managed[0]!.name}" is managed by Petty Cash. Use Petty Cash → Add Cash In for top-ups.`,
      );
    }
  }

  // Running balance per account, seeded from the cached value.
  const running = new Map<string, Decimal>(
    accounts.map((account) => [account.id, new Decimal(account.balance)]),
  );

  const rows: Prisma.PaymentAccountEntryCreateManyInput[] = lines.map((line) => {
    const debit = toMoney(dec(line.debit));
    const credit = toMoney(dec(line.credit));

    if (debit > 0 && credit > 0) {
      throw new ApiError(422, 'VALIDATION_ERROR', 'A ledger line cannot be both debit and credit');
    }
    if (debit === 0 && credit === 0) {
      throw new ApiError(422, 'VALIDATION_ERROR', 'A ledger line must move a non-zero amount');
    }

    const current = running.get(line.accountId)!;
    const next = nextAccountBalance(current, debit, credit);
    running.set(line.accountId, next);

    return {
      tenantId,
      accountId: line.accountId,
      source: line.source,
      sourceId: line.sourceId ?? null,
      transferGroupId: line.transferGroupId ?? null,
      description: line.description,
      debit,
      credit,
      balanceAfter: toMoney(next),
      entryDate: line.entryDate ?? new Date(),
      createdById,
    };
  });

  await tx.paymentAccountEntry.createMany({ data: rows });

  for (const [accountId, balance] of running) {
    await tx.paymentAccount.update({
      where: { id: accountId },
      data: { balance: toMoney(balance) },
    });
  }
}

/**
 * Post a movement that needs a non-negative source balance.
 *
 * Used for anything that spends real money (expenses, PO settlement,
 * withdrawals). Deposits and sales into an account skip this — they only add.
 */
export async function assertSufficientFunds(
  tx: Tx,
  tenantId: string,
  accountId: string,
  amount: Decimal | number | string,
  overdrawApproved = false,
): Promise<void> {
  if (overdrawApproved) return;

  // Lock the row so the funds check and the later posting in the same
  // transaction see a serialized balance (ARGUS #425).
  await lockForUpdate(tx, 'payment_accounts', '"id" = $1', [accountId]);

  const account = await tx.paymentAccount.findFirst({
    where: { id: accountId, tenantId },
    select: { name: true, balance: true },
  });

  if (!account) {
    throw new ApiError(404, 'NOT_FOUND', 'Payment account not found');
  }

  const requested = dec(amount);
  if (new Decimal(account.balance).lessThan(requested)) {
    throw new ApiError(422, 'VALIDATION_ERROR',
      `Insufficient funds in "${account.name}": available ${new Decimal(account.balance)
        .toDecimalPlaces(2)
        .toString()}, requested ${requested.toDecimalPlaces(2).toString()}`,
    );
  }
}

// ── Account CRUD ─────────────────────────────────────────────────────────────

export async function listPaymentAccounts(
  tenantId: string,
  filters: {
    status?: PaymentAccountStatus | undefined;
    type?: PaymentAccountType | undefined;
    search?: string | undefined;
  } = {},
) {
  const where: Prisma.PaymentAccountWhereInput = { tenantId };

  if (filters.status) where.status = filters.status;
  if (filters.type) where.type = filters.type;
  if (filters.search) {
    where.OR = [
      { name: { contains: filters.search, mode: 'insensitive' } },
      { accountNumber: { contains: filters.search, mode: 'insensitive' } },
    ];
  }

  const rows = await prisma.paymentAccount.findMany({
    where,
    include: {
      pettyCashFund: { select: { id: true, name: true } },
      methodMappings: {
        where: {
          isDefault: true,
          method: { isSystem: true, code: 'CASH' },
        },
        select: { id: true },
      },
    },
    orderBy: [{ status: 'asc' }, { createdAt: 'asc' }],
  });

  const accounts = rows.map(({ pettyCashFund, methodMappings, ...account }) => ({
    ...account,
    pettyCashFundId: pettyCashFund?.id ?? null,
    pettyCashFundName: pettyCashFund?.name ?? null,
    isCashDrawerAccount: methodMappings.length > 0,
  }));

  const totalBalance = accounts
    .filter((account) => account.status === PaymentAccountStatus.ACTIVE)
    .reduce((sum, account) => sum.plus(account.balance), new Decimal(0));

  return {
    accounts,
    totalBalance: toMoney(totalBalance),
  };
}

/**
 * Destination picker for operational roles (ARGUS #427).
 *
 * Returns only id/name/type so a cashier can choose where a POS/expense
 * payment lands without exposing balances, ledger history or the management
 * page. Petty-cash accounts are excluded because sale routing cannot use them.
 */
export async function listPaymentAccountDestinations(tenantId: string) {
  const accounts = await prisma.paymentAccount.findMany({
    where: {
      tenantId,
      status: PaymentAccountStatus.ACTIVE,
      pettyCashFund: null,
    },
    select: { id: true, name: true, type: true, status: true, isDefault: true },
    orderBy: { name: 'asc' },
  });

  return { accounts };
}

export async function getPaymentAccount(tenantId: string, accountId: string) {
  const account = await prisma.paymentAccount.findFirst({
    where: { id: accountId, tenantId },
  });

  if (!account) {
    throw new ApiError(404, 'NOT_FOUND', 'Payment account not found');
  }

  return account;
}

async function assertNotCashDrawerAccount(
  client: Tx,
  tenantId: string,
  accountId: string,
): Promise<void> {
  const mapping = await client.paymentMethodAccount.findFirst({
    where: {
      tenantId,
      accountId,
      isDefault: true,
      method: { isSystem: true, code: 'CASH' },
    },
    select: { id: true },
  });
  if (mapping) {
    throw new ApiError(
      409,
      'CASH_DRAWER_LOCKED',
      'The Cash Drawer account is fixed to the Cash payment method and cannot be edited or closed.',
    );
  }
}

export async function createPaymentAccount(
  tenantId: string,
  actorId: string,
  actorRole: string,
  input: CreatePaymentAccountInput,
) {
  assertPaymentAccountPolicy({
    operation: 'CREATE',
    actorRole,
    openingBalance: input.openingBalance,
  });

  const existing = await prisma.paymentAccount.findFirst({
    where: { tenantId, name: input.name },
    select: { id: true },
  });
  if (existing) {
    throw new ApiError(409, 'CONFLICT', `An account named "${input.name}" already exists`);
  }

  return prisma.$transaction(async (tx) => {
    if (input.isDefault) {
      // A tender method can only have one default; clear the previous holder
      // first so "oldest account wins" is no longer an accident.
      await tx.paymentAccount.updateMany({
        where: { tenantId, type: input.type, isDefault: true },
        data: { isDefault: false },
      });
    }

    const account = await tx.paymentAccount.create({
      data: {
        tenantId,
        name: input.name,
        type: input.type,
        createdById: actorId,
        ...(input.isDefault !== undefined ? { isDefault: input.isDefault } : {}),
        ...(input.feePercent !== undefined ? { feePercent: input.feePercent } : {}),
        ...(input.accountNumber !== undefined ? { accountNumber: input.accountNumber } : {}),
        ...(input.note !== undefined ? { note: input.note } : {}),
        ...(input.details !== undefined ? { details: input.details as Prisma.InputJsonValue } : {}),
      },
    });

    // Opening balance is a real ledger entry, not a magic starting number, so
    // the account book reconciles against the balance shown in the list.
    if (input.openingBalance > 0) {
      await postLedgerEntries(tx, tenantId, actorId, [
        {
          accountId: account.id,
          source: PaymentEntrySource.OPENING_BALANCE,
          description: 'Opening Balance',
          debit: input.openingBalance,
        },
      ]);
    }

    await syncSystemMethodMappingForAccount(tx, tenantId, account.id);

    await createAuditLogInTransaction(tx, {
      tenantId,
      actorId,
      actorRole,
      entityType: 'PaymentAccount',
      entityId: account.id,
      action: AUDIT_ACTIONS.PAYMENT_ACCOUNT_CREATED,
      after: {
        name: account.name,
        type: account.type,
        openingBalance: input.openingBalance,
        isDefault: account.isDefault,
        feePercent: account.feePercent.toString(),
      },
    });

    // Read through `tx`: the global client cannot see rows this transaction has
    // not committed yet, which would 404 on a successful create.
    const created = await tx.paymentAccount.findFirst({ where: { id: account.id, tenantId } });
    if (!created) {
      throw new ApiError(500, 'INTERNAL_SERVER_ERROR', 'Account was created but could not be read back');
    }
    return created;
  });
}

export async function updatePaymentAccount(
  tenantId: string,
  actorId: string,
  actorRole: string,
  accountId: string,
  input: UpdatePaymentAccountInput,
) {
  const before = await getPaymentAccount(tenantId, accountId);
  await assertNotCashDrawerAccount(prisma, tenantId, accountId);

  // The linked petty-cash account's name/type are owned by the fund settings so
  // the two surfaces cannot drift apart.
  const linkedFund = await prisma.pettyCashFund.findFirst({
    where: { paymentAccountId: accountId, tenantId },
    select: { id: true },
  });
  if (linkedFund) {
    if (input.name !== undefined && input.name !== before.name) {
      throw new ApiError(
        409,
        'CONFLICT',
        'Rename this account from Petty Cash → Settings so the fund stays in sync',
      );
    }
    if (input.type !== undefined && input.type !== before.type) {
      throw new ApiError(409, 'CONFLICT', 'The petty cash account type is fixed');
    }
  }

  if (input.name && input.name !== before.name) {
    const clash = await prisma.paymentAccount.findFirst({
      where: { tenantId, name: input.name, id: { not: accountId } },
      select: { id: true },
    });
    if (clash) {
      throw new ApiError(409, 'CONFLICT', `An account named "${input.name}" already exists`);
    }
  }

  // The metadata update and its audit row commit together. Using the global
  // audit writer here would let a rolled-back update leave an orphan row
  // (ARGUS #426).
  return prisma.$transaction(async (tx) => {
    if (input.type !== undefined && input.type !== before.type) {
      const mappings = await tx.paymentMethodAccount.findMany({
        where: { tenantId, accountId },
        include: { method: { select: { name: true, behavior: true } } },
      });
      const incompatible = mappings.find(
        (mapping) => !isAccountTypeAllowedForBehavior(input.type!, mapping.method.behavior),
      );
      if (incompatible) {
        throw new ApiError(
          409,
          'ACCOUNT_TYPE_MAPPED',
          `This account is assigned to "${incompatible.method.name}" in Payment Methods. Unassign it there before changing its type.`,
          { path: ['type'] },
        );
      }
    }

    const nextType = input.type ?? before.type;
    if (input.isDefault === true) {
      await tx.paymentAccount.updateMany({
        where: { tenantId, type: nextType, isDefault: true, id: { not: accountId } },
        data: { isDefault: false },
      });
    }

    const updated = await tx.paymentAccount.update({
      where: { id: accountId },
      data: {
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(input.type !== undefined ? { type: input.type } : {}),
        ...(input.isDefault !== undefined ? { isDefault: input.isDefault } : {}),
        ...(input.feePercent !== undefined ? { feePercent: input.feePercent } : {}),
        ...(input.accountNumber !== undefined ? { accountNumber: input.accountNumber } : {}),
        ...(input.note !== undefined ? { note: input.note } : {}),
        ...(input.details !== undefined ? { details: input.details as Prisma.InputJsonValue } : {}),
      },
    });

    await syncSystemMethodMappingForAccount(tx, tenantId, accountId);

    await createAuditLogInTransaction(tx, {
      tenantId,
      actorId,
      actorRole,
      entityType: 'PaymentAccount',
      entityId: accountId,
      action: AUDIT_ACTIONS.PAYMENT_ACCOUNT_UPDATED,
      before: {
        name: before.name,
        type: before.type,
        note: before.note,
        isDefault: before.isDefault,
        feePercent: before.feePercent.toString(),
      },
      after: {
        name: updated.name,
        type: updated.type,
        note: updated.note,
        isDefault: updated.isDefault,
        feePercent: updated.feePercent.toString(),
      },
    });

    return updated;
  });
}

// ── Money movements ──────────────────────────────────────────────────────────

export async function transferFunds(
  tenantId: string,
  actorId: string,
  actorRole: string,
  input: FundTransferInput,
) {
  const groupId = makeGroupId();
  const amount = dec(input.amount);
  assertPaymentAccountPolicy({
    operation: 'TRANSFER',
    actorRole,
    amount: amount.toNumber(),
  });

  return prisma.$transaction(async (tx) => {
    const [from, to] = await Promise.all([
      tx.paymentAccount.findFirst({
        where: { id: input.fromAccountId, tenantId },
        include: { pettyCashFund: { select: { id: true } } },
      }),
      tx.paymentAccount.findFirst({
        where: { id: input.toAccountId, tenantId },
        include: { pettyCashFund: { select: { id: true } } },
      }),
    ]);

    if (!from) throw new ApiError(404, 'NOT_FOUND', 'Source account not found');
    if (!to) throw new ApiError(404, 'NOT_FOUND', 'Destination account not found');

    // Draining petty cash is an expense, not a transfer; everything else about
    // a petty-cash account is managed by the fund service.
    if (from.pettyCashFund) {
      throw new ApiError(
        409,
        'CONFLICT',
        'This account is managed by Petty Cash. Record the spend as a Petty Cash expense instead.',
      );
    }

    await assertSufficientFunds(tx, tenantId, from.id, amount);

    const note = input.note?.trim();
    const description = note ? `Transfer to ${to.name} - ${note}` : `Transfer to ${to.name}`;
    const inbound = note ? `Transfer from ${from.name} - ${note}` : `Transfer from ${from.name}`;

    // A transfer INTO petty cash is a top-up by another name, so it is allowed
    // and must move the fund's running balance in the same transaction. The
    // `FUND_TRANSFER` source already counts toward the fund balance equation,
    // so the account book and the Petty Cash page stay reconciled.
    const destinationFundId = to.pettyCashFund?.id ?? null;

    await postLedgerEntries(
      tx,
      tenantId,
      actorId,
      [
        {
          accountId: from.id,
          source: PaymentEntrySource.FUND_TRANSFER,
          sourceId: groupId,
          transferGroupId: groupId,
          description,
          credit: amount,
          ...(input.entryDate !== undefined ? { entryDate: input.entryDate } : {}),
        },
        {
          accountId: to.id,
          source: PaymentEntrySource.FUND_TRANSFER,
          sourceId: groupId,
          transferGroupId: groupId,
          description: inbound,
          debit: amount,
          ...(input.entryDate !== undefined ? { entryDate: input.entryDate } : {}),
        },
      ],
      { allowPettyCashAccount: destinationFundId !== null },
    );

    if (destinationFundId) {
      await tx.pettyCashFund.update({
        where: { id: destinationFundId },
        data: { currentBalance: { increment: toMoney(amount) } },
      });
    }

    await createAuditLogInTransaction(tx, {
      tenantId,
      actorId,
      actorRole,
      entityType: 'PaymentAccountTransfer',
      entityId: groupId,
      action: AUDIT_ACTIONS.PAYMENT_ACCOUNT_TRANSFER,
      after: {
        from: from.name,
        to: to.name,
        amount: toMoney(amount),
        note: note ?? null,
      },
    });

    return { transferGroupId: groupId, amount: toMoney(amount) };
  });
}

/**
 * Money entering an account from outside the tracked accounts (owner's cash,
 * a bank interest credit, cash found in the drawer).
 *
 * The reference system models this as `Deposit` with an optional
 * "Deposit From" — when a source account IS supplied we record both legs so
 * the source's balance drops too.
 */
export async function depositFunds(
  tenantId: string,
  actorId: string,
  actorRole: string,
  accountId: string,
  input: DepositInput,
) {
  const groupId = makeGroupId();
  const amount = dec(input.amount);
  assertPaymentAccountPolicy({
    operation: 'DEPOSIT',
    actorRole,
    amount: amount.toNumber(),
  });

  return prisma.$transaction(async (tx) => {
    const target = await tx.paymentAccount.findFirst({
      where: { id: accountId, tenantId },
      include: { pettyCashFund: { select: { id: true } } },
    });
    if (!target) throw new ApiError(404, 'NOT_FOUND', 'Payment account not found');

    // ARGUS #431: petty cash is funded through Petty Cash -> Add Cash In, not
    // the generic deposit dialog. Reject it explicitly so a direct API call
    // gets a clear message instead of the generic ledger guard.
    if (target.pettyCashFund) {
      throw new ApiError(
        409,
        'CONFLICT',
        'This account is managed by Petty Cash. Add cash from Petty Cash → Add Cash In.',
      );
    }

    const lines: LedgerLine[] = [];
    const note = input.note?.trim();

    if (input.fromAccountId) {
      const source = await tx.paymentAccount.findFirst({
        where: { id: input.fromAccountId, tenantId },
        include: { pettyCashFund: { select: { id: true } } },
      });
      if (!source) throw new ApiError(404, 'NOT_FOUND', 'Source account not found');
      if (source.id === target.id) {
        throw new ApiError(422, 'VALIDATION_ERROR', 'Source and destination accounts must differ');
      }
      if (source.pettyCashFund) {
        throw new ApiError(
          409,
          'CONFLICT',
          'Petty cash cannot be a deposit source. Record the spend as a Petty Cash expense instead.',
        );
      }
      await assertSufficientFunds(tx, tenantId, source.id, amount);

      lines.push({
        accountId: source.id,
        source: PaymentEntrySource.DEPOSIT,
        sourceId: groupId,
        transferGroupId: groupId,
        description: note ? `Deposit to ${target.name} - ${note}` : `Deposit to ${target.name}`,
        credit: amount,
        ...(input.entryDate !== undefined ? { entryDate: input.entryDate } : {}),
      });
    }

    lines.push({
      accountId: target.id,
      source: PaymentEntrySource.DEPOSIT,
      sourceId: groupId,
      transferGroupId: groupId,
      description: note ? `Deposit - ${note}` : 'Deposit',
      debit: amount,
      ...(input.entryDate !== undefined ? { entryDate: input.entryDate } : {}),
    });

    await postLedgerEntries(tx, tenantId, actorId, lines);

    await createAuditLogInTransaction(tx, {
      tenantId,
      actorId,
      actorRole,
      entityType: 'PaymentAccountDeposit',
      entityId: groupId,
      action: AUDIT_ACTIONS.PAYMENT_ACCOUNT_DEPOSIT,
      after: {
        account: target.name,
        from: input.fromAccountId ?? null,
        amount: toMoney(amount),
        note: note ?? null,
      },
    });

    return { transferGroupId: groupId, amount: toMoney(amount) };
  });
}

export async function withdrawFunds(
  tenantId: string,
  actorId: string,
  actorRole: string,
  accountId: string,
  input: WithdrawalInput,
) {
  const groupId = makeGroupId();
  const amount = dec(input.amount);
  assertPaymentAccountPolicy({
    operation: 'WITHDRAW',
    actorRole,
    amount: amount.toNumber(),
  });

  return prisma.$transaction(async (tx) => {
    const source = await tx.paymentAccount.findFirst({
      where: { id: accountId, tenantId },
      include: { pettyCashFund: { select: { id: true } } },
    });
    if (!source) throw new ApiError(404, 'NOT_FOUND', 'Payment account not found');

    // ARGUS #431: petty cash is spent through Petty Cash -> Expense, not a
    // generic withdrawal. Block it explicitly for direct API callers too.
    if (source.pettyCashFund) {
      throw new ApiError(
        409,
        'CONFLICT',
        'Petty cash cannot be withdrawn directly. Record the spend as a Petty Cash expense instead.',
      );
    }

    await assertSufficientFunds(tx, tenantId, source.id, amount);

    const note = input.note?.trim();
    const lines: LedgerLine[] = [
      {
        accountId: source.id,
        source: PaymentEntrySource.WITHDRAWAL,
        sourceId: groupId,
        transferGroupId: groupId,
        description: note ? `Withdrawal - ${note}` : 'Withdrawal',
        credit: amount,
        ...(input.entryDate !== undefined ? { entryDate: input.entryDate } : {}),
      },
    ];

    if (input.toAccountId) {
      const target = await tx.paymentAccount.findFirst({
        where: { id: input.toAccountId, tenantId },
        include: { pettyCashFund: { select: { id: true } } },
      });
      if (!target) throw new ApiError(404, 'NOT_FOUND', 'Destination account not found');
      if (target.id === source.id) {
        throw new ApiError(422, 'VALIDATION_ERROR', 'Source and destination accounts must differ');
      }
      if (target.pettyCashFund) {
        throw new ApiError(
          409,
          'CONFLICT',
          'Petty cash cannot be a withdrawal destination. Use a fund transfer into Petty Cash instead.',
        );
      }
      lines.push({
        accountId: target.id,
        source: PaymentEntrySource.WITHDRAWAL,
        sourceId: groupId,
        transferGroupId: groupId,
        description: note ? `Withdrawal from ${source.name} - ${note}` : `Withdrawal from ${source.name}`,
        debit: amount,
        ...(input.entryDate !== undefined ? { entryDate: input.entryDate } : {}),
      });
    }

    await postLedgerEntries(tx, tenantId, actorId, lines);

    await createAuditLogInTransaction(tx, {
      tenantId,
      actorId,
      actorRole,
      entityType: 'PaymentAccountWithdrawal',
      entityId: groupId,
      action: AUDIT_ACTIONS.PAYMENT_ACCOUNT_WITHDRAWAL,
      after: { account: source.name, amount: toMoney(amount), note: note ?? null },
    });

    return { transferGroupId: groupId, amount: toMoney(amount) };
  });
}

/**
 * Retire an account. Its remaining balance must be swept somewhere first, so
 * closing can never silently make money disappear from the books.
 */
export async function closePaymentAccount(
  tenantId: string,
  actorId: string,
  actorRole: string,
  accountId: string,
  input: CloseAccountInput,
) {
  const groupId = makeGroupId();

  return prisma.$transaction(async (tx) => {
    const account = await tx.paymentAccount.findFirst({
      where: { id: accountId, tenantId },
      include: { pettyCashFund: { select: { id: true } } },
    });
    if (!account) throw new ApiError(404, 'NOT_FOUND', 'Payment account not found');
    if (account.status === PaymentAccountStatus.CLOSED) {
      throw new ApiError(409, 'CONFLICT', 'Account is already closed');
    }
    await assertNotCashDrawerAccount(tx, tenantId, accountId);
    if (account.pettyCashFund) {
      throw new ApiError(
        409,
        'CONFLICT',
        'This payment account is managed by Petty Cash and cannot be closed.',
      );
    }

    const balance = new Decimal(account.balance);
    assertPaymentAccountPolicy({
      operation: 'CLOSE',
      actorRole,
      amount: balance.toNumber(),
    });

    if (balance.greaterThan(0)) {
      if (!input.transferToAccountId) {
        throw new ApiError(422, 'VALIDATION_ERROR',
          'Select an account to receive the remaining balance before closing',
        );
      }

      const target = await tx.paymentAccount.findFirst({
        where: { id: input.transferToAccountId, tenantId },
        include: { pettyCashFund: { select: { id: true } } },
      });
      if (!target) throw new ApiError(404, 'NOT_FOUND', 'Destination account not found');
      if (target.id === account.id) {
        throw new ApiError(422, 'VALIDATION_ERROR', 'Choose a different destination account');
      }

      // Closing an account into petty cash is a legitimate sweep: it retires
      // the account and tops up the fund, so both balances are updated here.
      const destinationFundId = target.pettyCashFund?.id ?? null;

      await postLedgerEntries(
        tx,
        tenantId,
        actorId,
        [
          {
            accountId: account.id,
            source: PaymentEntrySource.CLOSING_TRANSFER,
            sourceId: groupId,
            transferGroupId: groupId,
            description: `Closing transfer to ${target.name}`,
            credit: balance,
          },
          {
            accountId: target.id,
            source: PaymentEntrySource.CLOSING_TRANSFER,
            sourceId: groupId,
            transferGroupId: groupId,
            description: `Closing transfer from ${account.name}`,
            debit: balance,
          },
        ],
        { allowPettyCashAccount: destinationFundId !== null },
      );

      if (destinationFundId) {
        await tx.pettyCashFund.update({
          where: { id: destinationFundId },
          data: { currentBalance: { increment: toMoney(balance) } },
        });
      }
    }

    const closed = await tx.paymentAccount.update({
      where: { id: account.id },
      data: {
        status: PaymentAccountStatus.CLOSED,
        closedAt: new Date(),
        closedById: actorId,
        ...(input.note !== undefined ? { note: input.note } : {}),
      },
    });

    await createAuditLogInTransaction(tx, {
      tenantId,
      actorId,
      actorRole,
      entityType: 'PaymentAccount',
      entityId: account.id,
      action: AUDIT_ACTIONS.PAYMENT_ACCOUNT_CLOSED,
      before: { status: account.status, balance: account.balance.toString() },
      after: { status: closed.status, sweptTo: input.transferToAccountId ?? null },
    });

    return closed;
  });
}

// ── Account book ─────────────────────────────────────────────────────────────

export async function getAccountBook(
  tenantId: string,
  accountId: string,
  query: {
    dateFrom?: string | undefined;
    dateTo?: string | undefined;
    source?: PaymentEntrySource | 'SALE_VOID' | undefined;
    page: number;
    pageSize: number;
  },
) {
  const account = await getPaymentAccount(tenantId, accountId);

  const where: Prisma.PaymentAccountEntryWhereInput = { tenantId, accountId };

  // ARGUS #429: date-only bounds are inclusive local calendar days, shared
  // with the tenant ledger, Expenses cash flow and inventory movement filters.
  const range = resolveInclusiveDateRange(query.dateFrom, query.dateTo);
  if (range.from || range.to) {
    where.entryDate = {
      ...(range.from ? { gte: range.from } : {}),
      ...(range.to ? { lte: range.to } : {}),
    };
  }

  // ARGUS #430: the source filter must match the displayed label. SALE_VOID
  // and SALE_REFUND are derived from the originating document id.
  const refundIds = await resolveRefundSourceIds(tenantId, where);
  applyLedgerSourceFilter(where, query.source, refundIds);

  const [entries, total] = await Promise.all([
    prisma.paymentAccountEntry.findMany({
      where,
      orderBy: [{ entryDate: 'desc' }, { createdAt: 'desc' }],
      skip: (query.page - 1) * query.pageSize,
      take: query.pageSize,
    }),
    prisma.paymentAccountEntry.count({ where }),
  ]);

  const totals = await prisma.paymentAccountEntry.aggregate({
    where,
    _sum: { debit: true, credit: true },
  });

  // ARGUS #1257: the sheet paired the account's all-time cached balance with
  // period-only debit/credit totals. Compute a real period statement instead:
  // opening balance before From, movement in the window, closing balance.
  const periodWhere: Prisma.PaymentAccountEntryWhereInput = { tenantId, accountId };
  if (range.from || range.to) {
    periodWhere.entryDate = {
      ...(range.from ? { gte: range.from } : {}),
      ...(range.to ? { lte: range.to } : {}),
    };
  }
  const [openingAgg, periodAgg] = await Promise.all([
    range.from
      ? prisma.paymentAccountEntry.aggregate({
          where: { tenantId, accountId, entryDate: { lt: range.from } },
          _sum: { debit: true, credit: true },
        })
      : Promise.resolve(null),
    prisma.paymentAccountEntry.aggregate({
      where: periodWhere,
      _sum: { debit: true, credit: true },
    }),
  ]);
  const openingBalance = dec(openingAgg?._sum.debit ?? undefined).minus(
    dec(openingAgg?._sum.credit ?? undefined),
  );
  const periodMovement = dec(periodAgg._sum.debit ?? undefined).minus(
    dec(periodAgg._sum.credit ?? undefined),
  );

  return {
    account,
    entries: entries.map((entry) => ({
      ...entry,
      ledgerKind: classifyLedgerSource(entry.source, entry.sourceId, refundIds),
    })),
    total,
    page: query.page,
    pageSize: query.pageSize,
    totalPages: ledgerTotalPages(total, query.pageSize),
    sums: {
      debit: toMoney(dec(totals._sum.debit ?? 0)),
      credit: toMoney(dec(totals._sum.credit ?? 0)),
    },
    balances: {
      opening: toMoney(openingBalance),
      movement: toMoney(periodMovement),
      closing: toMoney(openingBalance.plus(periodMovement)),
      hasDateFilter: Boolean(range.from || range.to),
    },
  };
}

/** Tenant-wide cash-flow view: every account's entries for a window. */
export async function getCashFlow(
  tenantId: string,
  query: {
    dateFrom?: string | undefined;
    dateTo?: string | undefined;
    accountId?: string | undefined;
    page: number;
    pageSize: number;
  },
) {
  const where: Prisma.PaymentAccountEntryWhereInput = { tenantId };

  if (query.accountId) where.accountId = query.accountId;
  const range = resolveInclusiveDateRange(query.dateFrom, query.dateTo);
  if (range.from || range.to) {
    where.entryDate = {
      ...(range.from ? { gte: range.from } : {}),
      ...(range.to ? { lte: range.to } : {}),
    };
  }

  const refundIds = await resolveRefundSourceIds(tenantId, where);

  const [entries, total] = await Promise.all([
    prisma.paymentAccountEntry.findMany({
      where,
      orderBy: [{ entryDate: 'desc' }, { createdAt: 'desc' }],
      skip: (query.page - 1) * query.pageSize,
      take: query.pageSize,
      include: { account: { select: { id: true, name: true, type: true } } },
    }),
    prisma.paymentAccountEntry.count({ where }),
  ]);

  const totals = await prisma.paymentAccountEntry.aggregate({
    where,
    _sum: { debit: true, credit: true },
  });

  return {
    entries: entries.map((entry) => ({
      ...entry,
      ledgerKind: classifyLedgerSource(entry.source, entry.sourceId, refundIds),
    })),
    total,
    page: query.page,
    pageSize: query.pageSize,
    totalPages: ledgerTotalPages(total, query.pageSize),
    sums: {
      debit: toMoney(dec(totals._sum.debit ?? 0)),
      credit: toMoney(dec(totals._sum.credit ?? 0)),
    },
  };
}

export const PAYMENT_ACCOUNT_TYPES = Object.values(PaymentAccountType);
export const PAYMENT_ENTRY_SOURCES = Object.values(PaymentEntrySource);
