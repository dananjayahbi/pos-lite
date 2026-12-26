import { NextResponse } from 'next/server';
import { auth } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { hasPermission } from '@/lib/utils/permissions';
import { PERMISSIONS } from '@/lib/constants/permissions';
import { QA_FIXTURE_NAME_PREFIX } from '@/lib/products/qaFixtureHygiene.core';
import { getTenantVariantUnitCatalog } from '@/lib/services/productUnit.service';
import { resolveRawMaterialUnitLabels } from '@/lib/services/rawMaterialUnitCatalog.core';

export async function GET() {
  try {
    const session = await auth();

    if (!session?.user) {
      return NextResponse.json(
        { success: false, error: { code: 'UNAUTHORIZED', message: 'Authentication required' } },
        { status: 401 },
      );
    }

    const tenantId = session.user.tenantId;
    if (!tenantId) {
      return NextResponse.json(
        { success: false, error: { code: 'UNAUTHORIZED', message: 'No tenant associated' } },
        { status: 401 },
      );
    }

    // ARGUS #1159: the hub rendered these rows to every role. Movement history
    // is stock data, so the API now enforces the same `stock:view` key as the
    // movements list (and the hub page).
    if (!hasPermission(session.user, PERMISSIONS.STOCK.viewStock)) {
      return NextResponse.json(
        {
          success: false,
          error: { code: 'FORBIDDEN', message: 'Insufficient permissions' },
        },
        { status: 403 },
      );
    }

    const movements = await prisma.stockMovement.findMany({
      // Same live-catalogue rule as the full movement ledger: soft-deleted or
      // archived products (including old QA fixture rows) are not operational
      // stock and must not appear on the dashboard.
      where: {
        tenantId,
        variant: {
          deletedAt: null,
          product: {
            deletedAt: null,
            isArchived: false,
            NOT: {
              name: { startsWith: QA_FIXTURE_NAME_PREFIX, mode: 'insensitive' },
            },
          },
        },
      },
      orderBy: { createdAt: 'desc' },
      take: 10,
      select: {
        id: true,
        createdAt: true,
        reason: true,
        quantityDelta: true,
        variant: { select: { sku: true, unit: true } },
        actor: { select: { email: true } },
      },
    });

    const unitCatalog = await getTenantVariantUnitCatalog(tenantId);
    const enriched = movements.map((movement) => {
      const labels = resolveRawMaterialUnitLabels(unitCatalog, movement.variant.unit);
      return {
        ...movement,
        variant: {
          sku: movement.variant.sku,
          unitShortLabel: labels.shortLabel,
          unitAllowDecimal: labels.allowDecimal,
        },
      };
    });

    return NextResponse.json({ success: true, data: enriched });
  } catch (error) {
    console.error('Recent movements error:', error);
    return NextResponse.json(
      { success: false, error: { code: 'INTERNAL_ERROR', message: 'Failed to fetch recent movements' } },
      { status: 500 },
    );
  }
}
