import { NextResponse } from 'next/server';

import { PERMISSIONS } from '@/lib/constants/permissions';
import { toErrorResponse } from '@/lib/api/error-envelope';
import { requirePaymentAccountAuth } from '@/lib/api/payment-account-guard';
import { listAvailablePaymentMethods } from '@/lib/services/paymentMethod.service';
import { ensureDefaultPaymentSetup } from '@/lib/services/defaultPaymentSetup.service';

/**
 * Active payment methods + accounts for New Sale / POS pickers. Safe fields
 * only: no balances or ledger data, and no management-only settings.
 */
export async function GET() {
  const guard = await requirePaymentAccountAuth(PERMISSIONS.PAYMENT_ACCOUNT.viewPaymentAccount);
  if (!guard.ok) return guard.response;

  try {
    try {
      await ensureDefaultPaymentSetup(guard.tenantId, guard.userId);
    } catch (seedError) {
      console.error('[GET /api/store/payment-methods/available] default seed skipped:', seedError);
    }
    const result = await listAvailablePaymentMethods(guard.tenantId);
    return NextResponse.json({ success: true, data: result });
  } catch (error) {
    return toErrorResponse(error, 'GET /api/store/payment-methods/available');
  }
}
