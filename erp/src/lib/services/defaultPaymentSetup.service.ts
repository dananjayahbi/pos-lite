import { Prisma } from '@/generated/prisma/client';
import { prisma } from '@/lib/prisma';
import { setupPettyCashFund } from '@/lib/services/petty-cash.service';
import { ensureDefaultPaymentMethods } from '@/lib/services/paymentMethod.service';

export const DEFAULT_SEEDED_ACCOUNTS = {
  cashDrawer: { name: 'Cash Drawer', type: 'CASH' },
  businessBank: { name: 'Business Bank Account', type: 'BANK' },
  courierClearing: { name: 'TransExpress COD Clearing Account', type: 'COURIER' },
} as const;

async function resolveSeedActorId(tenantId: string, preferredActorId?: string): Promise<string> {
  if (preferredActorId) return preferredActorId;

  const owner = await prisma.user.findFirst({
    where: { tenantId, role: 'OWNER', isActive: true, deletedAt: null },
    orderBy: { createdAt: 'asc' },
    select: { id: true },
  });
  if (owner) return owner.id;

  const fallback = await prisma.user.findFirst({
    where: { tenantId, isActive: true, deletedAt: null },
    orderBy: { createdAt: 'asc' },
    select: { id: true },
  });
  if (!fallback) {
    throw new Error('No active user is available to own seeded payment accounts');
  }
  return fallback.id;
}

async function ensureDefaultAccount(
  tenantId: string,
  actorId: string,
  input: { name: string; type: 'CASH' | 'BANK' | 'COURIER' },
) {
  const existing = await prisma.paymentAccount.findFirst({
    where: { tenantId, name: input.name },
  });
  if (existing) return existing;

  const defaultCount = await prisma.paymentAccount.count({
    where: { tenantId, type: input.type, isDefault: true },
  });

  try {
    return await prisma.paymentAccount.create({
      data: {
        tenantId,
        name: input.name,
        type: input.type,
        // Only become the type default when the tenant does not already have one.
        isDefault: defaultCount === 0,
        createdById: actorId,
        balance: 0,
      },
    });
  } catch (error) {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === 'P2002'
    ) {
      const raced = await prisma.paymentAccount.findFirst({
        where: { tenantId, name: input.name },
      });
      if (raced) return raced;
    }
    throw error;
  }
}

async function ensureMethodMappingIfEmpty(
  tenantId: string,
  methodCode: string,
  accountId: string,
) {
  const method = await prisma.paymentMethodOption.findUnique({
    where: { tenantId_code: { tenantId, code: methodCode } },
    select: { id: true },
  });
  if (!method) return;

  const existingCount = await prisma.paymentMethodAccount.count({
    where: { tenantId, methodId: method.id },
  });
  // Never replace a tenant's existing/default mapping. Only fill an empty method.
  if (existingCount > 0) return;

  try {
    await prisma.paymentMethodAccount.create({
      data: {
        tenantId,
        methodId: method.id,
        accountId,
        isDefault: true,
      },
    });
  } catch (error) {
    if (
      !(
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      )
    ) {
      throw error;
    }
  }
}

/**
 * Idempotently seed the default payment accounts / methods / mappings for a tenant.
 *
 * Safety guarantees:
 * - never edits or deletes existing accounts, balances, ledger entries or mappings;
 * - creates zero-balance accounts only (no opening-balance ledger postings);
 * - maps Card/LankaQR to Business Bank only when that method has no mapping yet;
 * - safe to run repeatedly and from multiple requests.
 */
export async function ensureDefaultPaymentSetup(
  tenantId: string,
  preferredActorId?: string,
): Promise<void> {
  const actorId = await resolveSeedActorId(tenantId, preferredActorId);

  const cashDrawer = await ensureDefaultAccount(
    tenantId,
    actorId,
    DEFAULT_SEEDED_ACCOUNTS.cashDrawer,
  );
  const businessBank = await ensureDefaultAccount(
    tenantId,
    actorId,
    DEFAULT_SEEDED_ACCOUNTS.businessBank,
  );
  const courierClearing = await ensureDefaultAccount(
    tenantId,
    actorId,
    DEFAULT_SEEDED_ACCOUNTS.courierClearing,
  );

  // Ensure the system methods exist and map type-compatible accounts
  // (Cash Drawer -> Cash, Business Bank -> Bank Transfer,
  // TransExpress COD Clearing Account -> COD).
  await ensureDefaultPaymentMethods(tenantId);

  // Main Petty Cash is owned by the Petty Cash fund flow so its account keeps
  // the pettyCashFund link and opening-balance rules. A failure here must not
  // block the other default accounts/methods from being available.
  try {
    await setupPettyCashFund(tenantId, actorId);
  } catch (error) {
    console.error('[ensureDefaultPaymentSetup] Petty Cash setup skipped:', error);
  }

  // Card and LankaQR default to the shared Business Bank Account when they have
  // no mapping yet. Existing live mappings (for example a card acquirer or
  // PayHere account) are intentionally left untouched.
  await ensureMethodMappingIfEmpty(tenantId, 'CARD', businessBank.id);
  await ensureMethodMappingIfEmpty(tenantId, 'LANKAQR', businessBank.id);

  // Cash must always be represented by the Cash Drawer account. For new tenants
  // ensureDefaultPaymentMethods already defaulted it from account.isDefault.
  await ensureMethodMappingIfEmpty(tenantId, 'CASH', cashDrawer.id);
  // Courier clearing is only ever mapped to the built-in COD method by
  // ensureDefaultPaymentMethods above, never to Cash/Card/Bank Transfer/QR.
  void courierClearing;
}
