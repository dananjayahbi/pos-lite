import { NextResponse } from 'next/server';
import { auth } from '@/lib/auth';
import { requirePermissionResponse } from '@/lib/api/permission-guard';
import { PERMISSIONS } from '@/lib/constants/permissions';
import { prisma } from '@/lib/prisma';
import { toErrorResponse } from '@/lib/api/error-envelope';

/**
 * Searchable variant options for the customer pricing rule dialog.
 *
 * Mirrors the promotions product picker: search runs server-side so variants
 * beyond the first page remain selectable, while an empty search returns the
 * first page of live variants to populate the dropdown immediately.
 */
export async function GET(request: Request) {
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

    const forbidden = requirePermissionResponse(
      session.user,
      PERMISSIONS.PROMOTION.editPromotion,
    );
    if (forbidden) return forbidden;

    const { searchParams } = new URL(request.url);
    const search = searchParams.get('search')?.trim().slice(0, 100) ?? '';
    const rawLimit = Number(searchParams.get('limit'));
    const limit = Number.isFinite(rawLimit)
      ? Math.min(Math.max(Math.trunc(rawLimit), 1), 100)
      : 50;

    const variants = await prisma.productVariant.findMany({
      where: {
        tenantId,
        deletedAt: null,
        product: { tenantId, deletedAt: null, isArchived: false },
        ...(search
          ? {
              OR: [
                { sku: { contains: search, mode: 'insensitive' as const } },
                { barcode: { contains: search, mode: 'insensitive' as const } },
                { form: { contains: search, mode: 'insensitive' as const } },
                { packSize: { contains: search, mode: 'insensitive' as const } },
                {
                  product: {
                    name: { contains: search, mode: 'insensitive' as const },
                  },
                },
              ],
            }
          : {}),
      },
      select: {
        id: true,
        sku: true,
        form: true,
        packSize: true,
        retailPrice: true,
        product: { select: { name: true } },
      },
      orderBy: [{ product: { name: 'asc' } }, { sku: 'asc' }],
      take: limit,
    });

    return NextResponse.json({
      success: true,
      data: variants.map((variant) => ({
        id: variant.id,
        sku: variant.sku,
        form: variant.form,
        packSize: variant.packSize,
        retailPrice: variant.retailPrice,
        product: { name: variant.product.name },
      })),
    });
  } catch (error) {
    return toErrorResponse(error, 'GET /api/store/customer-pricing-rules/variants');
  }
}
