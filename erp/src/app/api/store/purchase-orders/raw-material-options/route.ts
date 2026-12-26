import { NextRequest, NextResponse } from 'next/server';
import { auth } from '@/lib/auth';
import { hasPermission } from '@/lib/utils/permissions';
import { PERMISSIONS } from '@/lib/constants/permissions';
import { listRawMaterials } from '@/lib/services/rawMaterial.service';
import { toErrorResponse } from '@/lib/api/error-envelope';

/**
 * Lightweight raw-material lookup for the purchase-order line editor.
 *
 * Gated on purchase-order creation (not raw_material:view) so stock clerks who
 * can raise POs can still pick a raw material without gaining access to the
 * raw-material master page. Returns only the fields the PO form needs.
 */
export async function GET(request: NextRequest) {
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
    if (!hasPermission(session.user, PERMISSIONS.SUPPLIER.createPurchaseOrder)) {
      return NextResponse.json(
        { success: false, error: { code: 'FORBIDDEN', message: 'Insufficient permissions' } },
        { status: 403 },
      );
    }

    const search = request.nextUrl.searchParams.get('search')?.trim() ?? '';
    const result = await listRawMaterials(tenantId, {
      ...(search ? { search } : {}),
      page: 1,
      limit: 20,
    });

    return NextResponse.json({
      success: true,
      data: result.items
        .filter((item) => item.isActive)
        .map((item) => ({
          id: item.id,
          name: item.name,
          categoryName: item.categoryName,
          unit: item.unit,
          unitName: item.unitName,
          unitShortLabel: item.unitShortLabel,
          unitCost: item.unitCost,
          quantity: item.quantity,
        })),
    });
  } catch (error) {
    return toErrorResponse(error, 'GET /api/store/purchase-orders/raw-material-options');
  }
}
