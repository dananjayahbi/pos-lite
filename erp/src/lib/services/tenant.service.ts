import { prisma } from '@/lib/prisma';
import type { TenantStatus } from '@/generated/prisma/client';
import { Prisma } from '@/generated/prisma/client';
import { provisionTrialSubscriptionSafely } from '@/lib/billing/provisioning';
import { ensureDefaultPaymentSetup } from '@/lib/services/defaultPaymentSetup.service';

// ── Types ────────────────────────────────────────────────────────────────────

export interface CreateTenantInput {
  storeName: string;
  slug: string;
  ownerEmail: string;
  ownerPasswordHash: string;
  timezone: string;
  currency: string;
}

interface GetAllTenantsOptions {
  search?: string;
  status?: TenantStatus;
}

// ── Service Functions ────────────────────────────────────────────────────────

export async function getAllTenants(options: GetAllTenantsOptions = {}) {
  const { search, status } = options;

  const where: Prisma.TenantWhereInput = {
    deletedAt: null,
    ...(search && { name: { contains: search, mode: 'insensitive' as const } }),
    ...(status && { status }),
  };

  const businesses = await prisma.tenant.findMany({
    where,
    orderBy: { createdAt: 'asc' },
  });

  return { businesses, total: businesses.length };
}

export async function getTenantById(tenantId: string) {
  try {
    return await prisma.tenant.findUnique({
      where: { id: tenantId, deletedAt: null },
      include: {
        users: { take: 5 },
        _count: {
          select: {
            users: { where: { deletedAt: null } },
            products: { where: { deletedAt: null } },
            sales: true,
          },
        },
      },
    });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2025') {
      throw new Error('Business not found');
    }
    throw error;
  }
}

export async function createTenant(input: CreateTenantInput) {
  const { storeName, slug, ownerEmail, ownerPasswordHash, timezone } = input;

  // Check if 2 businesses already exist
  const existingCount = await prisma.tenant.count({ where: { deletedAt: null } });
  if (existingCount >= 2) {
    throw new Error('Maximum of 2 businesses allowed');
  }

  try {
    const tenant = await prisma.$transaction(async (tx) => {
      const created = await tx.tenant.create({
        data: {
          name: storeName,
          slug,
          status: 'ACTIVE',
          settings: {
            // Currency is always LKR for this deployment — ignore any input value.
            currency: 'LKR',
            timezone,
            vatRate: 0,
            ssclRate: 0,
            receiptFooter: '',
            enabledModules: ['appointments', 'delivery'],
          },
        },
      });

      await tx.user.create({
        data: {
          email: ownerEmail,
          passwordHash: ownerPasswordHash,
          role: 'OWNER',
          tenantId: created.id,
          permissions: [],
          isActive: true,
        },
      });

      return created;
    });

    // ── Billing provisioning (M30-01 / BUG-70) ────────────────────────────
    // Deliberately OUTSIDE the transaction: provisionTrialSubscriptionSafely
    // must never be able to roll back a successfully created tenant + owner.
    // This service currently has no callers (the live path is
    // POST /api/superadmin/tenants, which has its own hook), but the hook
    // belongs wherever a tenant row is inserted so the wiring is not lost
    // when this becomes the create path.
    await provisionTrialSubscriptionSafely(tenant.id);

    const owner = await prisma.user.findFirst({
      where: { tenantId: tenant.id, role: 'OWNER', isActive: true },
      orderBy: { createdAt: 'asc' },
      select: { id: true },
    });
    try {
      await ensureDefaultPaymentSetup(tenant.id, owner?.id);
    } catch (seedError) {
      console.error('[createTenant] default payment seed skipped:', seedError);
    }

    return tenant;
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError) {
      if (error.code === 'P2002') {
        throw new Error('A business with this slug already exists');
      }
    }
    throw error;
  }
}

export async function updateTenantStatus(
  tenantId: string,
  status: TenantStatus,
  actorId: string,
  extraData?: Prisma.TenantUpdateInput,
) {
  try {
    return await prisma.$transaction(async (tx) => {
      const tenant = await tx.tenant.update({
        where: { id: tenantId },
        data: { status, ...extraData },
      });

      await tx.auditLog.create({
        data: {
          tenantId,
          actorId,
          actorRole: 'SUPER_ADMIN',
          entityType: 'Tenant',
          entityId: tenantId,
          action: `STATUS_CHANGED_TO_${status}`,
          after: { status },
        },
      });

      return tenant;
    });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2025') {
      throw new Error('Business not found');
    }
    throw error;
  }
}

export async function suspendTenant(tenantId: string, actorId: string) {
  return updateTenantStatus(tenantId, 'SUSPENDED', actorId, { graceEndsAt: null });
}

export async function reactivateTenant(tenantId: string, actorId: string) {
  return updateTenantStatus(tenantId, 'ACTIVE', actorId, { graceEndsAt: null });
}

export async function getActiveTenantBySlug(slug: string) {
  return prisma.tenant.findFirst({
    where: { slug, deletedAt: null },
    select: { id: true, status: true },
  });
}
