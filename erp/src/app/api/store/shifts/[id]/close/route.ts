import { NextResponse } from 'next/server';
import { auth } from '@/lib/auth';
import { hasPermission } from '@/lib/utils/permissions';
import { PERMISSIONS } from '@/lib/constants/permissions';
import { CloseShiftSchema } from '@/lib/validators/shift.validators';
import { closeShift } from '@/lib/services/shift.service';
import { serializeNumber } from '@/lib/api/serialize';
import { isApiError } from '@/lib/api/errors';
import { prisma } from '@/lib/prisma';

/**
 * INF-04: the closure snapshot's money columns are `Decimal` at rest and would
 * otherwise JSON-serialize to strings. The Z-report and close pins both read
 * these as numbers, so normalize the snapshot at the route boundary.
 */
function serializeShiftCloseResult(result: unknown): unknown {
  if (!result || typeof result !== 'object') return result;
  const { closure, ...rest } = result as { closure?: Record<string, unknown> };
  if (!closure) return result;
  return {
    ...rest,
    closure: {
      ...closure,
      closingCashCount: serializeNumber(closure.closingCashCount as never),
      expectedCash: serializeNumber(closure.expectedCash as never),
      cashDifference: serializeNumber(closure.cashDifference as never),
      totalSalesAmount: serializeNumber(closure.totalSalesAmount as never),
      totalReturnsAmount: serializeNumber(closure.totalReturnsAmount as never),
      totalCashAmount: serializeNumber(closure.totalCashAmount as never),
      totalCardAmount: serializeNumber(closure.totalCardAmount as never),
      totalQrAmount: serializeNumber(closure.totalQrAmount as never),
    },
  };
}

export async function POST(_request: Request, props: { params: Promise<{ id: string }> }) {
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

    if (!hasPermission(session.user, PERMISSIONS.STAFF.closeShift)) {
      return NextResponse.json(
        { success: false, error: { code: 'FORBIDDEN', message: 'Insufficient permissions' } },
        { status: 403 },
      );
    }

    const { id } = await props.params;

    const body = await _request.json();
    const parsed = CloseShiftSchema.safeParse(body);
    if (!parsed.success) {
      const errors = parsed.error.issues.map((i) => ({
        path: i.path.join('.'),
        message: i.message,
      }));
      return NextResponse.json(
        { success: false, error: { code: 'VALIDATION_ERROR', message: 'Validation failed', details: errors } },
        { status: 400 },
      );
    }

    const result = await closeShift(tenantId, id, session.user.id, {
      closingCashCount: parsed.data.closingCashCount,
      ...(parsed.data.confirmDiscrepancy !== undefined
        ? { confirmDiscrepancy: parsed.data.confirmDiscrepancy }
        : {}),
      ...(parsed.data.notes !== undefined ? { notes: parsed.data.notes } : {}),
    });

    // Notification side-effect — non-blocking
    try {
      const recipients = await prisma.user.findMany({
        where: { tenantId, role: { in: ['OWNER', 'MANAGER'] }, isActive: true, deletedAt: null },
        select: { id: true },
      });
      if (recipients.length > 0) {
        const closure = result.closure;
        const totalSales = closure?.totalSalesCount ?? 0;
        const difference = closure?.cashDifference !== undefined
          ? Number(closure.cashDifference).toFixed(2)
          : '0.00';
        await prisma.notificationRecord.createMany({
          data: recipients.map((r) => ({
            tenantId,
            recipientId: r.id,
            type: 'SHIFT_CLOSED' as const,
            title: 'Shift Closed',
            body: `A shift was closed with ${totalSales} sale${totalSales !== 1 ? 's' : ''}. Cash difference: Rs. ${difference}.`,
            relatedEntityType: 'Shift',
            relatedEntityId: id,
          })),
        });
      }
    } catch (notifError) {
      console.warn('Shift close notification creation failed:', notifError);
    }

    return NextResponse.json({ success: true, data: serializeShiftCloseResult(result) });
  } catch (error) {
    if (isApiError(error)) {
      return NextResponse.json(
        {
          success: false,
          error: {
            code: error.code,
            message: error.message,
            ...(error.details !== undefined ? { details: error.details } : {}),
          },
        },
        { status: error.status },
      );
    }

    const message = error instanceof Error ? error.message : '';

    if (message === 'Shift not found') {
      return NextResponse.json(
        { success: false, error: { code: 'NOT_FOUND', message } },
        { status: 404 },
      );
    }
    if (message === 'Shift is not open') {
      return NextResponse.json(
        { success: false, error: { code: 'BAD_REQUEST', message } },
        { status: 400 },
      );
    }
    if (message.startsWith('FORBIDDEN:')) {
      return NextResponse.json(
        { success: false, error: { code: 'FORBIDDEN', message } },
        { status: 403 },
      );
    }

    console.error('POST /api/store/shifts/[id]/close error:', error);
    return NextResponse.json(
      { success: false, error: { code: 'INTERNAL_SERVER_ERROR', message: 'An unexpected error occurred' } },
      { status: 500 },
    );
  }
}
