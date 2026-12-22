import { NextResponse } from 'next/server';

import { auth } from '@/lib/auth';
import { toErrorResponse } from '@/lib/api/error-envelope';
import { PERMISSIONS } from '@/lib/constants/permissions';
import { findOpenExchangeCreditByReference, listOpenExchangeCredits } from '@/lib/services/return.service';
import { hasPermission } from '@/lib/utils/permissions';

/**
 * GET /api/store/returns/exchange-credits?customerId=...
 * Open (not yet used on a replacement sale) EXCHANGE credits for one customer.
 *
 * GET /api/store/returns/exchange-credits?ref=CMXYL6JZ[&customerId=...]
 * Look up one open exchange credit from its printed Return Ref (or full id).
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
    if (!hasPermission(session.user, PERMISSIONS.SALE.createSale)) {
      return NextResponse.json(
        { success: false, error: { code: 'FORBIDDEN', message: 'Insufficient permissions' } },
        { status: 403 },
      );
    }

    const params = new URL(request.url).searchParams;
    const customerId = params.get('customerId')?.trim() ?? '';
    const reference = (params.get('ref') ?? params.get('reference'))?.trim() ?? '';

    if (reference) {
      const credit = await findOpenExchangeCreditByReference(
        tenantId,
        reference,
        customerId || undefined,
      );
      return NextResponse.json({ success: true, data: { credit } });
    }

    if (!customerId) {
      return NextResponse.json(
        {
          success: false,
          error: {
            code: 'VALIDATION_ERROR',
            message: 'Enter a return reference or select a customer.',
          },
        },
        { status: 400 },
      );
    }

    const result = await listOpenExchangeCredits(tenantId, customerId);
    return NextResponse.json({ success: true, data: result });
  } catch (error) {
    return toErrorResponse(error, 'GET /api/store/returns/exchange-credits');
  }
}
