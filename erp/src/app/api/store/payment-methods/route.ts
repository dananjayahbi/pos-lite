import { NextResponse } from 'next/server';

import { PERMISSIONS } from '@/lib/constants/permissions';
import { toErrorResponse } from '@/lib/api/error-envelope';
import { requirePaymentAccountAuth } from '@/lib/api/payment-account-guard';
import { CreatePaymentMethodOptionSchema } from '@/lib/validators/payment-method.validators';
import {
  createPaymentMethodOption,
  listPaymentMethodsForManagement,
} from '@/lib/services/paymentMethod.service';
import { ensureDefaultPaymentSetup } from '@/lib/services/defaultPaymentSetup.service';

export async function GET() {
  const guard = await requirePaymentAccountAuth(PERMISSIONS.PAYMENT_ACCOUNT.managePaymentAccount);
  if (!guard.ok) return guard.response;

  try {
    try {
      await ensureDefaultPaymentSetup(guard.tenantId, guard.userId);
    } catch (seedError) {
      console.error('[GET /api/store/payment-methods] default seed skipped:', seedError);
    }
    const result = await listPaymentMethodsForManagement(guard.tenantId);
    return NextResponse.json({ success: true, data: result });
  } catch (error) {
    return toErrorResponse(error, 'GET /api/store/payment-methods');
  }
}

export async function POST(request: Request) {
  const guard = await requirePaymentAccountAuth(PERMISSIONS.PAYMENT_ACCOUNT.managePaymentAccount);
  if (!guard.ok) return guard.response;

  try {
    const body = await request.json();
    const parsed = CreatePaymentMethodOptionSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        {
          success: false,
          error: {
            code: 'VALIDATION_ERROR',
            message: 'Validation failed',
            details: parsed.error.flatten(),
          },
        },
        { status: 400 },
      );
    }

    const method = await createPaymentMethodOption(guard.tenantId, parsed.data);
    return NextResponse.json({ success: true, data: method }, { status: 201 });
  } catch (error) {
    return toErrorResponse(error, 'POST /api/store/payment-methods');
  }
}
