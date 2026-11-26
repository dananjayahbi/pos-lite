import { NextRequest, NextResponse } from 'next/server';
import { auth } from '@/lib/auth';
import { hasPermission } from '@/lib/utils/permissions';
import { PERMISSIONS } from '@/lib/constants/permissions';
import { getCommissionPayouts } from '@/lib/services/commission.service';
import { toErrorResponse } from '@/lib/api/error-envelope';
import { parseQueryInt, parseQueryDate } from '@/lib/api/query-params';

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

    // M20-01 (XC-03): permission-key gate instead of a hard-coded role list.
    // ARGUS #368: payout history exposes every cashier's commission, so it is
    // payroll data and requires payroll:view.
    if (!hasPermission(session.user, PERMISSIONS.PAYROLL.viewPayroll)) {
      return NextResponse.json(
        { success: false, error: { code: 'FORBIDDEN', message: 'Insufficient permissions' } },
        { status: 403 },
      );
    }

    const { searchParams } = new URL(request.url);
    const userId = searchParams.get('userId') ?? undefined;
    // XC-01: unvalidated new Date() → Invalid Date into Prisma (BUG-45 class).
    const periodStart = parseQueryDate(searchParams, 'periodStart');
    const periodEnd = parseQueryDate(searchParams, 'periodEnd');
    const page = parseQueryInt(searchParams, 'page', { default: 1, min: 1 }) ?? 1;
    const pageSize = parseQueryInt(searchParams, 'pageSize', { default: 20, min: 1, max: 100 }) ?? 20;

    // ARGUS #1238: an inverted window is a bad request, not an empty result set
    // that looks like "this period has no payouts".
    if (periodStart && periodEnd && periodEnd.getTime() < periodStart.getTime()) {
      return NextResponse.json(
        {
          success: false,
          error: {
            code: 'VALIDATION_ERROR',
            message: 'periodEnd must not be before periodStart',
          },
        },
        { status: 400 },
      );
    }

    const payouts = await getCommissionPayouts(tenantId, { userId, periodStart, periodEnd, page, pageSize });
    return NextResponse.json({ success: true, data: payouts });
  } catch (error) {
    // XC-01/INF-02: parser ApiErrors surface as their 400; unknown
    // errors are logged and returned as a generic, leak-free 500.
    return toErrorResponse(error, 'GET /api/store/staff/commissions/payouts');
  }
}
