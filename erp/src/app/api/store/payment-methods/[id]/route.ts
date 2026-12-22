import { NextResponse } from 'next/server';

import { PERMISSIONS } from '@/lib/constants/permissions';
import { toErrorResponse } from '@/lib/api/error-envelope';
import { requirePaymentAccountAuth } from '@/lib/api/payment-account-guard';
import { UpdatePaymentMethodOptionSchema } from '@/lib/validators/payment-method.validators';
import {
  deletePaymentMethodOption,
  listPaymentMethodsForManagement,
  updatePaymentMethodOption,
} from '@/lib/services/paymentMethod.service';

interface RouteParams {
  params: Promise<{ id: string }>;
}

export async function GET(_request: Request, { params }: RouteParams) {
  const guard = await requirePaymentAccountAuth(PERMISSIONS.PAYMENT_ACCOUNT.managePaymentAccount);
  if (!guard.ok) return guard.response;

  try {
    const { id } = await params;
    const { methods } = await listPaymentMethodsForManagement(guard.tenantId);
    const method = methods.find((entry) => entry.id === id);
    if (!method) {
      return NextResponse.json(
        { success: false, error: { code: 'NOT_FOUND', message: 'Payment method not found' } },
        { status: 404 },
      );
    }
    return NextResponse.json({ success: true, data: method });
  } catch (error) {
    return toErrorResponse(error, 'GET /api/store/payment-methods/[id]');
  }
}

export async function PATCH(request: Request, { params }: RouteParams) {
  const guard = await requirePaymentAccountAuth(PERMISSIONS.PAYMENT_ACCOUNT.managePaymentAccount);
  if (!guard.ok) return guard.response;

  try {
    const { id } = await params;
    const body = await request.json();
    const parsed = UpdatePaymentMethodOptionSchema.safeParse(body);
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

    const method = await updatePaymentMethodOption(guard.tenantId, id, parsed.data);
    return NextResponse.json({ success: true, data: method });
  } catch (error) {
    return toErrorResponse(error, 'PATCH /api/store/payment-methods/[id]');
  }
}

export async function DELETE(_request: Request, { params }: RouteParams) {
  const guard = await requirePaymentAccountAuth(PERMISSIONS.PAYMENT_ACCOUNT.managePaymentAccount);
  if (!guard.ok) return guard.response;

  try {
    const { id } = await params;
    const result = await deletePaymentMethodOption(guard.tenantId, id);
    return NextResponse.json({ success: true, data: result });
  } catch (error) {
    return toErrorResponse(error, 'DELETE /api/store/payment-methods/[id]');
  }
}
