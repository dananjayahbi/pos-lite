import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { z } from 'zod';
import bcrypt from 'bcryptjs';
import { prisma } from '@/lib/prisma';
import type { TenantStatus } from '@/generated/prisma/client';
import { requireSuperAdmin } from '@/lib/api/superadmin-guard';
import { provisionTrialSubscriptionSafely } from '@/lib/billing/provisioning';
import { ensureDefaultPaymentSetup } from '@/lib/services/defaultPaymentSetup.service';

// The currency is always LKR for this on-premises deployment. It is locked on
// the server side so only LKR can be persisted for any business.
const LOCKED_CURRENCY = 'LKR';

const createTenantSchema = z.object({
  storeName: z.string().min(2).max(80),
  slug: z.string().min(3).max(30).regex(/^[a-z0-9-]+$/),
  ownerEmail: z.string().email(),
  ownerPassword: z.string().min(8),
  timezone: z.string().min(1),
  currency: z.string().min(1),
});

export async function GET(request: NextRequest) {
  const guard = await requireSuperAdmin();
  if (!guard.ok) return guard.response;

  const { searchParams } = request.nextUrl;
  const search = searchParams.get('search') ?? '';
  const status = searchParams.get('status') ?? '';

  const where = {
    deletedAt: null,
    ...(search && {
      name: { contains: search, mode: 'insensitive' as const },
    }),
    ...(status && { status: status as TenantStatus }),
  };

  const businesses = await prisma.tenant.findMany({
    where,
    orderBy: { createdAt: 'asc' },
  });

  return NextResponse.json({ businesses, total: businesses.length });
}

export async function POST(request: NextRequest) {
  const guard = await requireSuperAdmin();
  if (!guard.ok) return guard.response;

  // Check if 2 businesses already exist
  const existingCount = await prisma.tenant.count({ where: { deletedAt: null } });
  if (existingCount >= 2) {
    return NextResponse.json(
      { error: 'Maximum of 2 businesses allowed. Cannot create more.' },
      { status: 403 },
    );
  }

  const body = await request.json();
  const parsed = createTenantSchema.safeParse(body);

  if (!parsed.success) {
    return NextResponse.json(
      { error: 'Validation failed', details: parsed.error.issues },
      { status: 400 },
    );
  }

  const { storeName, slug, ownerEmail, ownerPassword, timezone } = parsed.data;

  try {
    const existingTenant = await prisma.tenant.findFirst({
      where: { slug, deletedAt: null },
    });

    if (existingTenant) {
      return NextResponse.json({ error: 'Slug already in use' }, { status: 409 });
    }

    const existingUser = await prisma.user.findFirst({
      where: { email: ownerEmail, deletedAt: null },
    });

    if (existingUser) {
      return NextResponse.json({ error: 'Email already in use' }, { status: 409 });
    }

    const passwordHash = await bcrypt.hash(ownerPassword, 12);

    const tenant = await prisma.tenant.create({
      data: {
        name: storeName,
        slug,
        status: 'ACTIVE',
        settings: {
          // Currency is always LKR for this deployment — ignore any client value.
          currency: LOCKED_CURRENCY,
          timezone,
          vatRate: 0,
          ssclRate: 0,
          receiptFooter: '',
          enabledModules: ['appointments', 'delivery'],
        },
      },
    });

    const owner = await prisma.user.create({
      data: {
        tenantId: tenant.id,
        email: ownerEmail,
        passwordHash,
        role: 'OWNER',
      },
      select: { id: true },
    });

    // ─ Billing provisioning (M30-01 / BUG-70) ──────────────────────────────
    // Give the new tenant a TRIAL Subscription now that its row exists, so
    // `/billing` is reachable from day one instead of redirecting to `/`
    // (`createTrialSubscription` previously had zero callers). The hook is
    // non-fatal by design — a tenant must still be created when the plan
    // table is empty or provisioning hiccups. When the 2-business cap above
    // is lifted, this stays the single place billing is provisioned.
    await provisionTrialSubscriptionSafely(tenant.id);

    // Seed the default tenant payment accounts/methods/mappings. Non-fatal by
    // design; the payment endpoints also lazily ensure the same setup.
    try {
      await ensureDefaultPaymentSetup(tenant.id, owner.id);
    } catch (seedError) {
      console.error('[POST /api/superadmin/tenants] default payment seed skipped:', seedError);
    }

    return NextResponse.json({ id: tenant.id }, { status: 201 });
  } catch {
    return NextResponse.json({ error: 'Failed to create business' }, { status: 500 });
  }
}
