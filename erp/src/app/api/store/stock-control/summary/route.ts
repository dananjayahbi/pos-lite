import { NextResponse } from 'next/server';
import { auth } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { Prisma } from '@/generated/prisma/client';
import { LOW_STOCK_PRODUCT_SCOPE_SQL, LOW_STOCK_SQL_PREDICATE } from '@/lib/inventory/lowStockPredicate';
import { STOCK_SCOPE_SQL } from '@/lib/inventory/stockScope';
import { hasPermission } from '@/lib/utils/permissions';
import { PERMISSIONS } from '@/lib/constants/permissions';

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

    // ARGUS #1109: the dashboard summary is inventory data, so it needs the
    // same stock permission as the stock-control pages. Any authenticated user
    // (e.g. a cashier) could previously read product/low-stock counts.
    if (!hasPermission(session.user, PERMISSIONS.STOCK.viewStock)) {
      return NextResponse.json(
        {
          success: false,
          error: { code: 'STOCK_RESTRICTED', message: 'You do not have permission to view stock data.' },
        },
        { status: 403 },
      );
    }

    // ARGUS #1109: valuation uses the SAME permission as the valuation page
    // and its API (`stock:valuation:view`). The old `product:view_cost_price`
    // check let a stock clerk read the value here while the page blocked it.
    const canViewStockValue = hasPermission(session.user, PERMISSIONS.STOCK.viewStockValuation);

    const [totalProducts, lowStockResult, pendingStockTakes] = await Promise.all([
      prisma.product.count({
        where: { tenantId, deletedAt: null, isArchived: false },
      }),

      prisma.$queryRaw<[{ count: bigint }]>`
        SELECT COUNT(*) as count
        FROM "product_variants" pv
        JOIN "products" p ON pv."productId" = p."id"
        WHERE pv."tenantId" = ${tenantId}
          AND pv."deletedAt" IS NULL
          AND ${Prisma.raw(LOW_STOCK_PRODUCT_SCOPE_SQL)}
          AND ${Prisma.raw(LOW_STOCK_SQL_PREDICATE)}
      `,

      prisma.stockTakeSession.count({
        where: { tenantId, status: 'PENDING_APPROVAL' },
      }),
    ]);

    const lowStockVariants = Number(lowStockResult[0].count);

    // Do not even read the valuation aggregate without the permission.
    let totalStockValue: number | null = null;
    if (canViewStockValue) {
      const stockValueResult = await prisma.$queryRaw<[{ total: string | null }]>`
        SELECT SUM(pv."stockQuantity" * pv."retailPrice") as total
        FROM product_variants pv
        JOIN products p ON pv."productId" = p."id"
        WHERE pv."tenantId" = ${tenantId}
          AND ${Prisma.raw(STOCK_SCOPE_SQL)}
      `;
      totalStockValue = Number(stockValueResult[0].total ?? 0);
    }

    return NextResponse.json({
      success: true,
      data: {
        totalProducts,
        lowStockVariants,
        pendingStockTakes,
        totalStockValue,
      },
    });
  } catch (error) {
    console.error('Stock summary error:', error);
    return NextResponse.json(
      { success: false, error: { code: 'INTERNAL_ERROR', message: 'Failed to fetch stock summary' } },
      { status: 500 },
    );
  }
}
