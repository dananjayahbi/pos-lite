import { NextResponse } from 'next/server';
import { auth } from '@/lib/auth';
import { hasPermission } from '@/lib/utils/permissions';
import { PERMISSIONS } from '@/lib/constants/permissions';
import { listAvailablePaymentMethods } from '@/lib/services/paymentMethod.service';
import { ensureDefaultPaymentSetup } from '@/lib/services/defaultPaymentSetup.service';
import { toErrorResponse } from '@/lib/api/error-envelope';

/**
 * Payment methods usable for paying purchase orders (OUTBOUND + BOTH).
 * Separate from New Sale's INBOUND picker so Card/LankaQR/COD never appear
 * where a supplier payment is being set up.
 */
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
    if (!hasPermission(session.user, PERMISSIONS.SUPPLIER.createPurchaseOrder) &&
        !hasPermission(session.user, PERMISSIONS.PAYMENT_ACCOUNT.settlePurchaseOrder)) {
      return NextResponse.json(
        { success: false, error: { code: 'FORBIDDEN', message: 'Insufficient permissions' } },
        { status: 403 },
      );
    }

    try {
      await ensureDefaultPaymentSetup(tenantId, session.user.id);
    } catch {
      // Default seed is best-effort; the available-method read below still works.
    }

    const result = await listAvailablePaymentMethods(tenantId, 'outbound');
    return NextResponse.json({ success: true, data: result });
  } catch (error) {
    return toErrorResponse(error, 'GET /api/store/purchase-orders/payment-method-options');
  }
}
