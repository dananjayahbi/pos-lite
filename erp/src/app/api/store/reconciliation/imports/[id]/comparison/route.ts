import { NextResponse } from 'next/server';

import {
  internalError,
  notFound,
  requireDeliveryAuth,
  validationError,
} from '@/lib/api/delivery-route';
import { PERMISSIONS } from '@/lib/constants/permissions';
import { getStatementImportComparison } from '@/lib/services/reconciliation.service';

/**
 * GET /api/store/reconciliation/imports/[id]/comparison
 * Returns the comparison layout saved when the statement was imported.
 */
export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const guard = await requireDeliveryAuth(PERMISSIONS.DELIVERY.viewReconciliation);
  if (!guard.ok) return guard.response;

  const { id } = await context.params;
  if (!id) return validationError(null, 'An import id is required');

  try {
    const result = await getStatementImportComparison(guard.tenantId, id);
    if (!result) return notFound('Statement import not found');
    if (!result.comparison) return notFound('No saved comparison for this import');
    return NextResponse.json({ success: true, data: result });
  } catch (error) {
    console.error('GET /api/store/reconciliation/imports/[id]/comparison error:', error);
    return internalError('An unexpected error occurred');
  }
}
