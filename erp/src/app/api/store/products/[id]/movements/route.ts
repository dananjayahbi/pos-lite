import { NextRequest, NextResponse } from 'next/server';
import { auth } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { getTenantVariantUnitCatalog } from '@/lib/services/productUnit.service';
import { resolveRawMaterialUnitLabels } from '@/lib/services/rawMaterialUnitCatalog.core';

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const session = await auth();
    if (!session?.user?.tenantId) {
      return NextResponse.json(
        { success: false, error: { code: 'UNAUTHORIZED', message: 'Authentication required' } },
        { status: 401 },
      );
    }

    const { id: productId } = await params;
    const url = request.nextUrl;
    const from = url.searchParams.get('from');
    const to = url.searchParams.get('to');
    const page = parseInt(url.searchParams.get('page') || '1', 10);
    const limit = Math.min(parseInt(url.searchParams.get('limit') || '25', 10), 100);

    const variants = await prisma.productVariant.findMany({
      where: { productId, tenantId: session.user.tenantId, deletedAt: null },
      select: { id: true },
    });
    const variantIds = variants.map((v) => v.id);

    if (variantIds.length === 0) {
      return NextResponse.json({
        success: true,
        data: [],
        meta: { page, limit, total: 0, totalPages: 0 },
      });
    }

    const where: Record<string, unknown> = {
      tenantId: session.user.tenantId,
      variantId: { in: variantIds },
    };
    if (from || to) {
      where.createdAt = {
        ...(from ? { gte: new Date(from) } : {}),
        ...(to ? { lte: new Date(to) } : {}),
      };
    }

    const [movements, total] = await Promise.all([
      prisma.stockMovement.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        include: {
          actor: { select: { id: true, email: true } },
          variant: { select: { sku: true, unit: true, product: { select: { name: true } } } },
        },
        skip: (page - 1) * limit,
        take: limit,
      }),
      prisma.stockMovement.count({ where }),
    ]);

    const unitCatalog = await getTenantVariantUnitCatalog(session.user.tenantId);
    const enrichedMovements = movements.map((movement) => {
      const info = resolveRawMaterialUnitLabels(unitCatalog, movement.variant.unit);
      return {
        ...movement,
        variant: {
          ...movement.variant,
          unitShortLabel: info.shortLabel,
          unitAllowDecimal: info.allowDecimal,
        },
      };
    });

    return NextResponse.json({
      success: true,
      data: enrichedMovements,
      meta: { page, limit, total, totalPages: Math.ceil(total / limit) },
    });
  } catch (error) {
    console.error('GET /api/store/products/[id]/movements error:', error);
    return NextResponse.json(
      { success: false, error: { code: 'INTERNAL_SERVER_ERROR', message: 'An unexpected error occurred' } },
      { status: 500 },
    );
  }
}
