import { NextRequest, NextResponse } from 'next/server';
import { auth } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { hasPermission } from '@/lib/utils/permissions';
import { PERMISSIONS } from '@/lib/constants/permissions';
import { omitVariantCostFields } from '@/lib/services/product.service';

export async function POST(req: NextRequest) {
  const session = await auth();
  if (!session?.user?.tenantId) {
    return NextResponse.json(
      { success: false, error: { message: 'Unauthorized' } },
      { status: 401 },
    );
  }

  // ARGUS #1146: this payload carries every variant scalar, so it may only be
  // served to users who can edit products (the bulk price dialog) and the
  // cost/wholesale fields are still gated by the cost-price permission.
  if (!hasPermission(session.user, PERMISSIONS.PRODUCT.editProduct)) {
    return NextResponse.json(
      { success: false, error: { code: 'FORBIDDEN', message: 'Insufficient permissions' } },
      { status: 403 },
    );
  }

  const body = await req.json();
  const { productIds } = body as { productIds: unknown };

  if (
    !Array.isArray(productIds) ||
    productIds.length === 0 ||
    !productIds.every((id): id is string => typeof id === 'string')
  ) {
    return NextResponse.json(
      { success: false, error: { message: 'productIds must be a non-empty array of strings' } },
      { status: 400 },
    );
  }

  const variants = await prisma.productVariant.findMany({
    where: {
      productId: { in: productIds },
      deletedAt: null,
      product: { tenantId: session.user.tenantId, deletedAt: null },
    },
    include: {
      product: {
        select: { name: true, taxRule: true, brand: { select: { name: true } } },
      },
    },
    orderBy: [{ productId: 'asc' }, { sku: 'asc' }],
  });

  const canViewCost = hasPermission(session.user, PERMISSIONS.PRODUCT.viewCostPrice);
  const data = canViewCost ? variants : variants.map(omitVariantCostFields);

  return NextResponse.json({ success: true, data });
}
