import { NextResponse } from 'next/server';
import { auth } from '@/lib/auth';
import { hasPermission } from '@/lib/utils/permissions';
import { PERMISSIONS } from '@/lib/constants/permissions';
import { getPOs, createPO } from '@/lib/services/purchaseOrder.service';
import { canCreatePurchaseOrderWithStatus } from '@/lib/services/purchaseOrderPermissions.core';
import { isValidIsoDay } from '@/lib/services/purchaseOrderDateRange.core';
import { CreatePOSchema } from '@/lib/validators/purchaseOrder.validators';
import { POStatus } from '@/generated/prisma/client';
import { parseQueryInt } from '@/lib/api/query-params';
import { toErrorResponse } from '@/lib/api/error-envelope';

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

    if (!hasPermission(session.user, PERMISSIONS.SUPPLIER.viewSupplier)) {
      return NextResponse.json(
        { success: false, error: { code: 'FORBIDDEN', message: 'Insufficient permissions' } },
        { status: 403 },
      );
    }

    const { searchParams } = new URL(request.url);
    const statusParam = searchParams.get('status');
    const from = searchParams.get('from') ?? undefined;
    const to = searchParams.get('to') ?? undefined;

    // The two date inputs are plain `yyyy-mm-dd` days. Reject anything else
    // before it reaches the range builder, so a malformed filter is a 400 and
    // never a silently widened result set (ARGUS #230).
    if ((from !== undefined && !isValidIsoDay(from)) || (to !== undefined && !isValidIsoDay(to))) {
      return NextResponse.json(
        {
          success: false,
          error: {
            code: 'VALIDATION_ERROR',
            message: 'from and to must be valid yyyy-mm-dd dates',
          },
        },
        { status: 400 },
      );
    }

    const result = await getPOs(tenantId, {
      supplierId: searchParams.get('supplierId') ?? undefined,
      status: statusParam && statusParam in POStatus ? (statusParam as POStatus) : undefined,
      from,
      to,
      // XC-01: malformed page/limit now 400 instead of NaN → 500.
      page: parseQueryInt(searchParams, 'page', { min: 1, max: 1_000_000 }),
      limit: parseQueryInt(searchParams, 'limit', { min: 1, max: 200 }),
    });

    return NextResponse.json({ success: true, data: result });
  } catch (error) {
    // XC-01/INF-02: parser ApiErrors surface as their 400; unknown
    // errors are logged and returned as a generic, leak-free 500.
    return toErrorResponse(error, 'GET /api/store/purchase-orders');
  }
}

export async function POST(request: Request) {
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

    const body = await request.json();
    const parsed = CreatePOSchema.safeParse(body);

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

    // "Create as SENT" commits the order to the supplier, which is an approval
    // action: create-only roles may save a DRAFT but must not bypass the
    // purchase_order:approve separation (ARGUS #224).
    if (
      !canCreatePurchaseOrderWithStatus(
        parsed.data.status,
        hasPermission(session.user, PERMISSIONS.SUPPLIER.approvePurchaseOrder),
      )
    ) {
      return NextResponse.json(
        {
          success: false,
          error: {
            code: 'FORBIDDEN',
            message: 'Sending a purchase order requires the purchase_order:approve permission',
          },
        },
        { status: 403 },
      );
    }

    const po = await createPO(
      tenantId,
      session.user.id,
      {
        ...parsed.data,
        ...(parsed.data.discountType !== undefined
          ? { discountType: parsed.data.discountType }
          : {}),
      },
      session.user.role,
    );

    return NextResponse.json({ success: true, data: po }, { status: 201 });
  } catch (error) {
    const message = error instanceof Error ? error.message : '';

    if (
      message === 'Supplier not found' ||
      message.startsWith('Variant not found') ||
      message.startsWith('Raw material not found')
    ) {
      return NextResponse.json(
        { success: false, error: { code: 'NOT_FOUND', message } },
        { status: 404 },
      );
    }

    if (message.includes('At least one line') || message.startsWith('Raw material quantity')) {
      return NextResponse.json(
        { success: false, error: { code: 'VALIDATION_ERROR', message } },
        { status: 400 },
      );
    }

    if (
      message.startsWith('Payment method cannot') ||
      message.startsWith('Payment account is not assigned')
    ) {
      return NextResponse.json(
        { success: false, error: { code: 'VALIDATION_ERROR', message } },
        { status: 422 },
      );
    }

    if (message.startsWith('Expected delivery date')) {
      return NextResponse.json(
        { success: false, error: { code: 'VALIDATION_ERROR', message } },
        { status: 400 },
      );
    }

    if (message.includes('already in use') || message.includes('not found or closed')) {
      return NextResponse.json(
        { success: false, error: { code: 'CONFLICT', message } },
        { status: 409 },
      );
    }

    if (message.startsWith('Could not allocate a purchase order reference')) {
      return NextResponse.json(
        { success: false, error: { code: 'CONFLICT', message } },
        { status: 409 },
      );
    }

    console.error('POST /api/store/purchase-orders error:', error);
    return NextResponse.json(
      { success: false, error: { code: 'INTERNAL_SERVER_ERROR', message: 'An unexpected error occurred' } },
      { status: 500 },
    );
  }
}
