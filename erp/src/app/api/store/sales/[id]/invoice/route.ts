import { NextResponse } from 'next/server';

import { auth } from '@/lib/auth';
import { hasPermission } from '@/lib/utils/permissions';
import { PERMISSIONS } from '@/lib/constants/permissions';
import { getSaleInvoiceData } from '@/lib/services/order-invoice.service';

/**
 * GET /api/store/sales/[id]/invoice
 * Printable A4 invoice payload for the Sales page, including in-store sales
 * that have no Delivery record.
 */
export async function GET(_request: Request, props: { params: Promise<{ id: string }> }) {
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
  if (!hasPermission(session.user, PERMISSIONS.SALE.viewSale)) {
    return NextResponse.json(
      { success: false, error: { code: 'FORBIDDEN', message: 'Insufficient permissions' } },
      { status: 403 },
    );
  }

  const { id } = await props.params;
  try {
    const data = await getSaleInvoiceData(tenantId, id);
    return NextResponse.json({ success: true, data });
  } catch (error) {
    const message = error instanceof Error ? error.message : '';
    if (message === 'Sale not found') {
      return NextResponse.json(
        { success: false, error: { code: 'NOT_FOUND', message: 'Sale not found' } },
        { status: 404 },
      );
    }
    console.error('GET /api/store/sales/[id]/invoice error:', error);
    return NextResponse.json(
      {
        success: false,
        error: { code: 'INTERNAL_SERVER_ERROR', message: 'An unexpected error occurred' },
      },
      { status: 500 },
    );
  }
}
