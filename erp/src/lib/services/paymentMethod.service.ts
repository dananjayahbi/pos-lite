import { randomUUID } from 'node:crypto';

import { prisma } from '@/lib/prisma';
import { ApiError } from '@/lib/api/errors';
import {
  Prisma,
  type PaymentAccountStatus,
  type PaymentAccountType,
  type PaymentMethodBehavior,
  type PaymentMethodDirection,
  type PaymentMethodOption,
} from '@/generated/prisma/client';
import type {
  CreatePaymentMethodOptionInput,
  UpdatePaymentMethodOptionInput,
} from '@/lib/validators/payment-method.validators';
import {
  defaultDirectionForBehavior,
  isAccountTypeAllowedForBehavior,
  PAYMENT_METHOD_ALLOWED_ACCOUNT_LABEL,
} from '@/lib/payments/payment-method-rules';

type DbClient = Pick<
  Prisma.TransactionClient,
  'paymentMethodOption' | 'paymentMethodAccount' | 'paymentAccount'
>;

export type LegacyTenderMethod = 'CASH' | 'CARD' | 'BANK_TRANSFER' | 'LANKAQR' | 'COD';

const DEFAULT_PAYMENT_METHODS = [
  { code: 'CASH', name: 'Cash', behavior: 'CASH', sortOrder: 1 },
  { code: 'CARD', name: 'Card', behavior: 'CARD', sortOrder: 2 },
  { code: 'BANK_TRANSFER', name: 'Bank Transfer', behavior: 'BANK_TRANSFER', sortOrder: 3 },
  { code: 'LANKAQR', name: 'LankaQR', behavior: 'LANKAQR', sortOrder: 4 },
  { code: 'COD', name: 'COD', behavior: 'COD', sortOrder: 5 },
] as const;

const SYSTEM_ACCOUNT_TYPE_BY_CODE: Record<string, PaymentAccountType> = {
  CASH: 'CASH',
  CARD: 'CREDIT_CARD',
  BANK_TRANSFER: 'BANK',
  LANKAQR: 'PAYMENT_GATEWAY',
  COD: 'COURIER',
};

const ACCOUNT_TYPE_TO_SYSTEM_CODE: Partial<Record<PaymentAccountType, string>> = {
  CASH: 'CASH',
  CREDIT_CARD: 'CARD',
  BANK: 'BANK_TRANSFER',
  PAYMENT_GATEWAY: 'LANKAQR',
  COURIER: 'COD',
};

const CUSTOM_BEHAVIORS: ReadonlySet<PaymentMethodBehavior> = new Set([
  'CARD',
  'BANK_TRANSFER',
  'DIGITAL_GATEWAY',
  'COD',
]);

/** Legacy tender classification used by historical reports/returns. */
export function legacyMethodForBehavior(behavior: PaymentMethodBehavior): LegacyTenderMethod {
  switch (behavior) {
    case 'CASH':
      return 'CASH';
    case 'BANK_TRANSFER':
      return 'BANK_TRANSFER';
    case 'LANKAQR':
      return 'LANKAQR';
    case 'COD':
      return 'COD';
    case 'CARD':
    case 'DIGITAL_GATEWAY':
    default:
      return 'CARD';
  }
}

export function behaviorLabel(behavior: PaymentMethodBehavior): string {
  switch (behavior) {
    case 'CASH':
      return 'Cash';
    case 'CARD':
      return 'Card';
    case 'BANK_TRANSFER':
      return 'Bank Transfer';
    case 'LANKAQR':
      return 'LankaQR';
    case 'COD':
      return 'COD';
    case 'DIGITAL_GATEWAY':
    default:
      return 'Digital Gateway';
  }
}

export function paymentMethodOptionLabel(option: {
  name?: string | null;
  paymentMethodNameSnapshot?: string | null;
}): string | null {
  return option.paymentMethodNameSnapshot?.trim() || option.name?.trim() || null;
}

function activeMappedAccount<
  T extends {
    isDefault: boolean;
    account: {
      id: string;
      name: string;
      type: PaymentAccountType;
      status: PaymentAccountStatus;
      isDefault: boolean;
      pettyCashFund: { id: string } | null;
    };
  },
>(links: T[], behavior?: PaymentMethodBehavior) {
  const eligible = links.filter(
    (link) =>
      link.account.status === 'ACTIVE' &&
      link.account.pettyCashFund === null &&
      (behavior === undefined ||
        isAccountTypeAllowedForBehavior(link.account.type, behavior)),
  );
  const chosen =
    eligible.find((link) => link.isDefault) ??
    eligible.find((link) => link.account.isDefault) ??
    eligible[0];
  return { eligible, chosen };
}

function slugifyMethodName(name: string): string {
  const slug = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 36);
  return slug || 'custom';
}

async function createUniqueCustomCode(client: DbClient, tenantId: string, name: string) {
  const base = `custom_${slugifyMethodName(name)}`;
  let code = base;
  for (let attempt = 0; attempt < 20; attempt += 1) {
    const existing = await client.paymentMethodOption.findUnique({
      where: { tenantId_code: { tenantId, code } },
      select: { id: true },
    });
    if (!existing) return code;
    code = `${base}_${randomUUID().slice(0, 6)}`;
  }
  return `${base}_${randomUUID().slice(0, 12)}`;
}

async function assertNameAvailable(
  client: DbClient,
  tenantId: string,
  name: string,
  excludeId?: string,
) {
  const existing = await client.paymentMethodOption.findFirst({
    where: {
      tenantId,
      name: { equals: name.trim(), mode: 'insensitive' },
      ...(excludeId ? { id: { not: excludeId } } : {}),
    },
    select: { id: true, name: true },
  });
  if (existing) {
    throw new ApiError(
      409,
      'PAYMENT_METHOD_NAME_TAKEN',
      `A payment method named "${existing.name}" already exists`,
      { path: ['name'] },
    );
  }
}

/**
 * Ensure the five system methods exist and that accounts which match a system
 * type are mapped to it. Idempotent: safe to call from management/picker reads
 * and from account create/update. Existing custom methods are never touched.
 */
export async function ensureDefaultPaymentMethods(
  tenantId: string,
  client: DbClient = prisma,
): Promise<void> {
  const existing = await client.paymentMethodOption.findMany({
    where: { tenantId },
    select: { id: true, code: true },
  });
  const byCode = new Map(existing.map((row) => [row.code, row.id]));

  for (const def of DEFAULT_PAYMENT_METHODS) {
    if (byCode.has(def.code)) continue;
    try {
      const created = await client.paymentMethodOption.create({
        data: {
          tenantId,
          code: def.code,
          name: def.name,
          behavior: def.behavior,
          direction: defaultDirectionForBehavior(def.behavior),
          isSystem: true,
          isActive: true,
          requiresReference: false,
          allowSplit: true,
          sortOrder: def.sortOrder,
        },
        select: { id: true, code: true },
      });
      byCode.set(created.code, created.id);
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        // A concurrent call or an older custom method may already hold this
        // name/code. Reuse whichever row now owns the code; never rename or
        // overwrite existing methods.
        const raced = await client.paymentMethodOption.findFirst({
          where: {
            tenantId,
            OR: [
              { code: def.code },
              { name: { equals: def.name, mode: 'insensitive' } },
            ],
          },
          select: { id: true, code: true },
        });
        if (raced) {
          byCode.set(def.code, raced.id);
          continue;
        }
      }
      throw error;
    }
  }

  const accounts = await client.paymentAccount.findMany({
    where: { tenantId },
    select: { id: true, type: true, isDefault: true },
  });
  if (accounts.length === 0) return;

  const links = await client.paymentMethodAccount.findMany({
    where: { tenantId },
    select: { methodId: true, accountId: true },
  });
  const linkKeys = new Set(links.map((link) => `${link.methodId}:${link.accountId}`));

  for (const account of accounts) {
    const code = ACCOUNT_TYPE_TO_SYSTEM_CODE[account.type];
    if (!code) continue;
    const methodId = byCode.get(code);
    if (!methodId) continue;
    if (linkKeys.has(`${methodId}:${account.id}`)) continue;
    await client.paymentMethodAccount.upsert({
      where: { methodId_accountId: { methodId, accountId: account.id } },
      create: {
        id: `pma_${randomUUID()}`,
        tenantId,
        methodId,
        accountId: account.id,
        isDefault: account.isDefault,
      },
      update: {},
    });
  }
}

/**
 * Keep the system-method mapping in sync when an account is created or edited.
 * Custom-method mappings are preserved; only mappings to system methods follow
 * the account's current type/default flag.
 */
export async function syncSystemMethodMappingForAccount(
  client: DbClient,
  tenantId: string,
  accountId: string,
): Promise<void> {
  try {
    await ensureDefaultPaymentMethods(tenantId, client);
  } catch {
    // Best-effort helper used inside an already-validated account transaction;
    // resolution still falls back to the account type if a mapping is missing.
    return;
  }

  const account = await client.paymentAccount.findFirst({
    where: { id: accountId, tenantId },
    select: { id: true, type: true, isDefault: true, status: true },
  });
  if (!account) return;

  const targetCode = ACCOUNT_TYPE_TO_SYSTEM_CODE[account.type];
  const mappings = await client.paymentMethodAccount.findMany({
    where: { tenantId, accountId },
    include: { method: { select: { id: true, code: true, isSystem: true } } },
  });

  if (!targetCode) return;

  const targetMethod = mappings.find((m) => m.method.isSystem && m.method.code === targetCode)
    ?.method;

  let methodId = targetMethod?.id;
  if (!methodId) {
    const target = await client.paymentMethodOption.findUnique({
      where: { tenantId_code: { tenantId, code: targetCode } },
      select: { id: true },
    });
    if (!target) return;
    methodId = target.id;
  }

  // Keep other compatible system mappings intact (a BANK account may be shared
  // by Bank Transfer, Card and LankaQR). Incompatible type changes are blocked
  // in updatePaymentAccount before reaching this helper.

  if (account.isDefault) {
    await client.paymentMethodAccount.updateMany({
      where: { tenantId, methodId, accountId: { not: accountId } },
      data: { isDefault: false },
    });
  }

  await client.paymentMethodAccount.upsert({
    where: { methodId_accountId: { methodId, accountId } },
    create: {
      id: `pma_${randomUUID()}`,
      tenantId,
      methodId,
      accountId,
      isDefault: account.isDefault,
    },
    update: { isDefault: account.isDefault },
  });
}

export async function listPaymentMethodsForManagement(tenantId: string) {
  await ensureDefaultPaymentMethods(tenantId);

  const methods = await prisma.paymentMethodOption.findMany({
    where: { tenantId },
    include: {
      accounts: {
        include: {
          account: {
            select: {
              id: true,
              name: true,
              type: true,
              status: true,
              accountNumber: true,
              isDefault: true,
              pettyCashFund: { select: { id: true } },
            },
          },
        },
        orderBy: [{ isDefault: 'desc' }, { createdAt: 'asc' }],
      },
      _count: { select: { sales: true, payments: true, refunds: true } },
    },
    orderBy: [{ isSystem: 'desc' }, { sortOrder: 'asc' }, { createdAt: 'asc' }],
  });

  return {
    methods: methods.map((method) => {
      const { eligible, chosen } = activeMappedAccount(method.accounts, method.behavior);
      const defaultAccountId = chosen?.account.id ?? null;
      return {
        id: method.id,
        code: method.code,
        name: method.name,
        behavior: method.behavior,
        direction: method.direction,
        isSystem: method.isSystem,
        isActive: method.isActive,
        requiresReference: method.requiresReference,
        allowSplit: method.allowSplit,
        sortOrder: method.sortOrder,
        legacyMethod: legacyMethodForBehavior(method.behavior),
        usageCount: method._count.sales + method._count.payments + method._count.refunds,
        accounts: method.accounts.map((link) => ({
          id: link.account.id,
          name: link.account.name,
          type: link.account.type,
          status: link.account.status,
          accountNumber: link.account.accountNumber,
          accountIsDefault: link.account.isDefault,
          isDefault: link.account.id === defaultAccountId,
          isSelectable:
            eligible.some((entry) => entry.account.id === link.account.id) &&
            isAccountTypeAllowedForBehavior(link.account.type, method.behavior),
          isPettyCash: link.account.pettyCashFund !== null,
        })),
      };
    }),
  };
}

export interface AvailablePaymentMethod {
  id: string;
  code: string;
  name: string;
  behavior: PaymentMethodBehavior;
  direction: PaymentMethodDirection;
  isSystem: boolean;
  requiresReference: boolean;
  allowSplit: boolean;
  sortOrder: number;
  legacyMethod: LegacyTenderMethod;
  accounts: Array<{
    id: string;
    name: string;
    type: PaymentAccountType;
    accountNumber: string | null;
    isDefault: boolean;
  }>;
}

/**
 * Active methods + selectable accounts for a picker.
 *
 * - `inbound` (default): New Sale / POS — INBOUND + BOTH methods only.
 * - `outbound`: Purchase Order supplier payments — OUTBOUND + BOTH only.
 */
export async function listAvailablePaymentMethods(
  tenantId: string,
  mode: 'inbound' | 'outbound' = 'inbound',
): Promise<{
  methods: AvailablePaymentMethod[];
}> {
  await ensureDefaultPaymentMethods(tenantId);

  const directions: PaymentMethodDirection[] =
    mode === 'outbound' ? ['OUTBOUND', 'BOTH'] : ['INBOUND', 'BOTH'];

  const methods = await prisma.paymentMethodOption.findMany({
    where: { tenantId, isActive: true, direction: { in: directions } },
    include: {
      accounts: {
        include: {
          account: {
            select: {
              id: true,
              name: true,
              type: true,
              status: true,
              accountNumber: true,
              isDefault: true,
              pettyCashFund: { select: { id: true } },
            },
          },
        },
        orderBy: [{ isDefault: 'desc' }, { createdAt: 'asc' }],
      },
    },
    orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
  });

  const result: AvailablePaymentMethod[] = [];
  for (const method of methods) {
    const { eligible, chosen } = activeMappedAccount(method.accounts, method.behavior);
    const accounts = eligible.map((link) => ({
      id: link.account.id,
      name: link.account.name,
      type: link.account.type,
      accountNumber: link.account.accountNumber,
      isDefault: link.account.id === chosen?.account.id,
    }));
    if (accounts.length === 0) continue;
    result.push({
      id: method.id,
      code: method.code,
      name: method.name,
      behavior: method.behavior,
      direction: method.direction,
      isSystem: method.isSystem,
      requiresReference: method.requiresReference,
      allowSplit: method.allowSplit,
      sortOrder: method.sortOrder,
      legacyMethod: legacyMethodForBehavior(method.behavior),
      accounts,
    });
  }
  return { methods: result };
}

export interface ResolvedSalePaymentMethod {
  id: string;
  code: string;
  name: string;
  behavior: PaymentMethodBehavior;
  isSystem: boolean;
  requiresReference: boolean;
  allowSplit: boolean;
  legacyMethod: LegacyTenderMethod;
}

export async function resolveSalePaymentMethod(
  client: DbClient,
  tenantId: string,
  methodId: string,
  legacyMethod?: LegacyTenderMethod,
): Promise<ResolvedSalePaymentMethod> {
  const method = await client.paymentMethodOption.findFirst({
    where: { id: methodId, tenantId },
  });
  if (!method || !method.isActive || method.direction === 'OUTBOUND') {
    throw new ApiError(
      422,
      'PAYMENT_METHOD_UNAVAILABLE',
      'The selected payment method is no longer available. Pick another method.',
      { path: ['paymentMethodId'] },
    );
  }
  const expectedLegacy = legacyMethodForBehavior(method.behavior);
  if (legacyMethod && legacyMethod !== expectedLegacy) {
    throw new ApiError(
      422,
      'PAYMENT_METHOD_MISMATCH',
      'The selected payment method does not match its tender type. Pick the method again.',
      { path: ['paymentMethodId'] },
    );
  }
  return {
    id: method.id,
    code: method.code,
    name: method.name,
    behavior: method.behavior,
    isSystem: method.isSystem,
    requiresReference: method.requiresReference,
    allowSplit: method.allowSplit,
    legacyMethod: expectedLegacy,
  };
}

export interface ResolvedSaleMethodAccount {
  id: string;
  name: string;
  type: PaymentAccountType;
}

/**
 * Resolve the account a method settles into. Custom methods only accept
 * accounts explicitly assigned to them; system methods fall back to their
 * historical account type if an older account has no mapping yet.
 */
export async function resolveSaleMethodAccount(
  client: DbClient,
  tenantId: string,
  method: ResolvedSalePaymentMethod,
  preferredAccountId?: string,
): Promise<ResolvedSaleMethodAccount> {
  const links = await client.paymentMethodAccount.findMany({
    where: { tenantId, methodId: method.id },
    include: {
      account: {
        select: {
          id: true,
          name: true,
          type: true,
          status: true,
          isDefault: true,
          pettyCashFund: { select: { id: true } },
        },
      },
    },
    orderBy: { createdAt: 'asc' },
  });
  const { eligible, chosen } = activeMappedAccount(links, method.behavior);

  if (preferredAccountId) {
    const match = eligible.find((link) => link.account.id === preferredAccountId);
    if (!match) {
      throw new ApiError(
        422,
        'PAYMENT_ACCOUNT_NOT_ASSIGNED',
        `The selected account is not an active account assigned to "${method.name}". Pick another account.`,
        { path: ['paymentAccountId'] },
      );
    }
    return {
      id: match.account.id,
      name: match.account.name,
      type: match.account.type,
    };
  }

  if (chosen) {
    return {
      id: chosen.account.id,
      name: chosen.account.name,
      type: chosen.account.type,
    };
  }

  if (method.isSystem) {
    const fallbackType = SYSTEM_ACCOUNT_TYPE_BY_CODE[method.code];
    if (fallbackType) {
      const fallback = await client.paymentAccount.findFirst({
        where: {
          tenantId,
          type: fallbackType,
          status: 'ACTIVE',
          pettyCashFund: null,
        },
        orderBy: [{ isDefault: 'desc' }, { createdAt: 'asc' }],
        select: { id: true, name: true, type: true, isDefault: true },
      });
      if (fallback) {
        await client.paymentMethodAccount.upsert({
          where: { methodId_accountId: { methodId: method.id, accountId: fallback.id } },
          create: {
            id: `pma_${randomUUID()}`,
            tenantId,
            methodId: method.id,
            accountId: fallback.id,
            isDefault: fallback.isDefault,
          },
          update: { isDefault: fallback.isDefault },
        });
        return { id: fallback.id, name: fallback.name, type: fallback.type };
      }
    }
  }

  throw new ApiError(
    422,
    'PAYMENT_ACCOUNT_REQUIRED',
    `No active account is assigned to "${method.name}". Add or assign an account under Payment Accounts → Payment Methods.`,
    { path: ['paymentAccountId'] },
  );
}

async function validateAccountLinks(
  client: DbClient,
  tenantId: string,
  behavior: PaymentMethodBehavior,
  links: Array<{ accountId: string; isDefault?: boolean | undefined }> | undefined,
) {
  if (!links || links.length === 0) return [] as Array<{ accountId: string; isDefault: boolean }>;
  const uniqueIds = [...new Set(links.map((link) => link.accountId))];
  const accounts = await client.paymentAccount.findMany({
    where: { tenantId, id: { in: uniqueIds } },
    select: {
      id: true,
      name: true,
      type: true,
      status: true,
      pettyCashFund: { select: { id: true } },
    },
  });
  if (accounts.length !== uniqueIds.length) {
    throw new ApiError(
      422,
      'PAYMENT_ACCOUNT_INVALID',
      'One or more selected accounts do not belong to this store.',
      { path: ['accounts'] },
    );
  }
  const byId = new Map(accounts.map((account) => [account.id, account]));
  for (const account of accounts) {
    if (account.status !== 'ACTIVE') {
      throw new ApiError(
        422,
        'PAYMENT_ACCOUNT_CLOSED',
        `Account "${account.name}" is closed and cannot be assigned to a payment method.`,
        { path: ['accounts'] },
      );
    }
    if (account.pettyCashFund) {
      throw new ApiError(
        422,
        'PAYMENT_ACCOUNT_PETTY_CASH',
        `Account "${account.name}" is managed by Petty Cash and cannot receive sale payments.`,
        { path: ['accounts'] },
      );
    }
    if (account.type === 'COURIER' && behavior !== 'COD') {
      throw new ApiError(
        422,
        'PAYMENT_ACCOUNT_COURIER',
        `Account "${account.name}" is a courier COD account and can only be assigned to a COD payment method.`,
        { path: ['accounts'] },
      );
    }
    if (!isAccountTypeAllowedForBehavior(account.type, behavior)) {
      throw new ApiError(
        422,
        'PAYMENT_ACCOUNT_TYPE_MISMATCH',
        `${behaviorLabel(behavior)} methods can only use ${PAYMENT_METHOD_ALLOWED_ACCOUNT_LABEL[behavior]}. "${account.name}" is a ${account.type} account.`,
        { path: ['accounts'] },
      );
    }
  }

  const requestedDefault = links.find((link) => link.isDefault === true)?.accountId;
  const defaultId = requestedDefault && byId.has(requestedDefault) ? requestedDefault : uniqueIds[0];
  return uniqueIds.map((accountId) => ({
    accountId,
    isDefault: accountId === defaultId,
  }));
}

export async function createPaymentMethodOption(
  tenantId: string,
  input: CreatePaymentMethodOptionInput,
) {
  return prisma.$transaction(async (tx) => {
    await assertNameAvailable(tx, tenantId, input.name);
    const code = await createUniqueCustomCode(tx, tenantId, input.name);
    const links = await validateAccountLinks(tx, tenantId, input.behavior, input.accounts);
    const created = await tx.paymentMethodOption.create({
      data: {
        tenantId,
        code,
        name: input.name.trim(),
        behavior: input.behavior,
        direction: input.direction ?? defaultDirectionForBehavior(input.behavior),
        isSystem: false,
        isActive: input.isActive,
        requiresReference: input.requiresReference,
        allowSplit: input.allowSplit,
        sortOrder: input.sortOrder,
        accounts: {
          create: links.map((link) => ({
            id: `pma_${randomUUID()}`,
            tenantId,
            accountId: link.accountId,
            isDefault: link.isDefault,
          })),
        },
      },
      select: { id: true },
    });
    return getPaymentMethodOption(tenantId, created.id, tx);
  });
}

async function getPaymentMethodOption(tenantId: string, id: string, client: DbClient = prisma) {
  const method = await client.paymentMethodOption.findFirst({
    where: { id, tenantId },
    include: {
      accounts: {
        include: {
          account: {
            select: {
              id: true,
              name: true,
              type: true,
              status: true,
              accountNumber: true,
              isDefault: true,
              pettyCashFund: { select: { id: true } },
            },
          },
        },
        orderBy: [{ isDefault: 'desc' }, { createdAt: 'asc' }],
      },
      _count: { select: { sales: true, payments: true, refunds: true } },
    },
  });
  if (!method) {
    throw new ApiError(404, 'NOT_FOUND', 'Payment method not found');
  }
  const { chosen } = activeMappedAccount(method.accounts, method.behavior);
  const defaultAccountId = chosen?.account.id ?? null;
  return {
    id: method.id,
    code: method.code,
    name: method.name,
    behavior: method.behavior,
    direction: method.direction,
    isSystem: method.isSystem,
    isActive: method.isActive,
    requiresReference: method.requiresReference,
    allowSplit: method.allowSplit,
    sortOrder: method.sortOrder,
    legacyMethod: legacyMethodForBehavior(method.behavior),
    usageCount: method._count.sales + method._count.payments + method._count.refunds,
    accounts: method.accounts.map((link) => ({
      id: link.account.id,
      name: link.account.name,
      type: link.account.type,
      status: link.account.status,
      accountNumber: link.account.accountNumber,
      accountIsDefault: link.account.isDefault,
      isDefault: link.account.id === defaultAccountId,
      isSelectable:
        link.account.status === 'ACTIVE' &&
        link.account.pettyCashFund === null &&
        isAccountTypeAllowedForBehavior(link.account.type, method.behavior),
      isPettyCash: link.account.pettyCashFund !== null,
    })),
  };
}

export async function updatePaymentMethodOption(
  tenantId: string,
  id: string,
  input: UpdatePaymentMethodOptionInput,
) {
  return prisma.$transaction(async (tx) => {
    const existing = await tx.paymentMethodOption.findFirst({
      where: { id, tenantId },
    });
    if (!existing) {
      throw new ApiError(404, 'NOT_FOUND', 'Payment method not found');
    }
    if (existing.isSystem && existing.code === 'CASH') {
      throw new ApiError(
        422,
        'CASH_METHOD_LOCKED',
        'The built-in Cash method is fixed to the cash drawer account and cannot be edited.',
        { path: ['id'] },
      );
    }
    const nextName = input.name?.trim();
    if (nextName !== undefined && existing.isSystem && nextName !== existing.name) {
      throw new ApiError(
        422,
        'SYSTEM_METHOD_NAME_LOCKED',
        'Built-in payment method names cannot be changed.',
        { path: ['name'] },
      );
    }
    if (input.name !== undefined) {
      await assertNameAvailable(tx, tenantId, input.name, id);
    }
    if (input.behavior !== undefined) {
      if (!CUSTOM_BEHAVIORS.has(input.behavior)) {
        throw new ApiError(422, 'VALIDATION_ERROR', 'Invalid payment method behaviour');
      }
      if (existing.isSystem && input.behavior !== existing.behavior) {
        throw new ApiError(
          422,
          'SYSTEM_METHOD_BEHAVIOR_LOCKED',
          'The tender type of a default payment method cannot be changed.',
          { path: ['behavior'] },
        );
      }
    }

    const nextBehavior = input.behavior ?? existing.behavior;
    let links: Array<{ accountId: string; isDefault: boolean }> | undefined;
    if (input.accounts !== undefined) {
      links = await validateAccountLinks(tx, tenantId, nextBehavior, input.accounts);
    } else if (input.behavior !== undefined && input.behavior !== existing.behavior) {
      const currentLinks = await tx.paymentMethodAccount.findMany({
        where: { tenantId, methodId: id },
        select: { accountId: true, isDefault: true },
      });
      await validateAccountLinks(tx, tenantId, nextBehavior, currentLinks);
    }

    await tx.paymentMethodOption.update({
      where: { id },
      data: {
        ...(input.name !== undefined ? { name: input.name.trim() } : {}),
        ...(input.behavior !== undefined ? { behavior: input.behavior } : {}),
        ...(input.direction !== undefined ? { direction: input.direction } : {}),
        ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
        ...(input.requiresReference !== undefined
          ? { requiresReference: input.requiresReference }
          : {}),
        ...(input.allowSplit !== undefined ? { allowSplit: input.allowSplit } : {}),
        ...(input.sortOrder !== undefined ? { sortOrder: input.sortOrder } : {}),
      },
    });

    if (links !== undefined) {
      const keepIds = links.map((link) => link.accountId);
      await tx.paymentMethodAccount.deleteMany({
        where: {
          tenantId,
          methodId: id,
          ...(keepIds.length > 0 ? { accountId: { notIn: keepIds } } : {}),
        },
      });
      for (const link of links) {
        await tx.paymentMethodAccount.upsert({
          where: { methodId_accountId: { methodId: id, accountId: link.accountId } },
          create: {
            id: `pma_${randomUUID()}`,
            tenantId,
            methodId: id,
            accountId: link.accountId,
            isDefault: link.isDefault,
          },
          update: { isDefault: link.isDefault },
        });
      }
    }

    return getPaymentMethodOption(tenantId, id, tx);
  });
}

export async function deletePaymentMethodOption(tenantId: string, id: string) {
  const method = await prisma.paymentMethodOption.findFirst({
    where: { id, tenantId },
    include: {
      _count: { select: { sales: true, payments: true, refunds: true } },
    },
  });
  if (!method) {
    throw new ApiError(404, 'NOT_FOUND', 'Payment method not found');
  }
  if (method.isSystem) {
    throw new ApiError(
      409,
      'SYSTEM_PAYMENT_METHOD',
      'Default payment methods cannot be deleted. You can hide them instead.',
    );
  }
  const usage = method._count.sales + method._count.payments + method._count.refunds;
  if (usage > 0) {
    throw new ApiError(
      409,
      'PAYMENT_METHOD_IN_USE',
      `"${method.name}" has already been used in sales or returns. Hide it instead of deleting it.`,
    );
  }
  await prisma.paymentMethodOption.delete({ where: { id } });
  return { deleted: true };
}

export type PaymentMethodOptionEntity = PaymentMethodOption;
export type { Prisma };
