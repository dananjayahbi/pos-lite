import { NextRequest, NextResponse } from 'next/server';
import { auth } from '@/lib/auth';
import { hasPermission } from '@/lib/utils/permissions';
import { PERMISSIONS } from '@/lib/constants/permissions';
import { isApiError } from '@/lib/api/errors';
import { OpenShiftSchema } from '@/lib/validators/shift.validators';
import { openShift, getShifts } from '@/lib/services/shift.service';
import { clockIn } from '@/lib/services/timeclock.service';
import { prisma } from '@/lib/prisma';
import {
  applyShiftListScope,
} from '@/lib/shifts/shift-access-scope';
import { resolveShiftAccessForUser } from '@/lib/shifts/shift-access-request';
import type { ShiftStatus } from '@/generated/prisma/client';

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

    // ARGUS #111: `shift:view` is a cashier capability (their own POS shift),
    // so it is not a management gate. Non-managers can only read their own
    // shifts; the tenant-wide ledger stays with OWNER/MANAGER (view history).
    const scope = resolveShiftAccessForUser(session.user);
    if (scope.kind === 'forbidden') {
      return NextResponse.json(
        { success: false, error: { code: 'FORBIDDEN', message: 'Insufficient permissions' } },
        { status: 403 },
      );
    }

    const url = request.nextUrl;
    const cashierId = url.searchParams.get('cashierId') ?? undefined;
    // ARGUS #1139: an unknown status used to be cast straight to the Prisma
    // enum and surface as an unhandled 500. Validate it and name the offending
    // value in a 400 instead.
    const rawStatus = url.searchParams.get('status');
    let status: ShiftStatus | undefined;
    if (rawStatus !== null && rawStatus !== '') {
      if (rawStatus !== 'OPEN' && rawStatus !== 'CLOSED') {
        return NextResponse.json(
          {
            success: false,
            error: {
              code: 'VALIDATION_ERROR',
              message: `Invalid status "${rawStatus}". Expected OPEN or CLOSED.`,
            },
          },
          { status: 400 },
        );
      }
      status = rawStatus;
    }
    // Malformed dates/paging have the same failure mode: reject before the
    // query instead of letting an Invalid Date or NaN reach Prisma.
    const fromRaw = url.searchParams.get('from');
    const toRaw = url.searchParams.get('to');
    const from = fromRaw ? new Date(fromRaw) : undefined;
    const to = toRaw ? new Date(toRaw) : undefined;
    if ((from && Number.isNaN(from.getTime())) || (to && Number.isNaN(to.getTime()))) {
      return NextResponse.json(
        {
          success: false,
          error: {
            code: 'VALIDATION_ERROR',
            message: 'from and to must be valid ISO dates',
          },
        },
        { status: 400 },
      );
    }
    const pageRaw = url.searchParams.get('page');
    const limitRaw = url.searchParams.get('limit');
    const page = pageRaw ? Number(pageRaw) : 1;
    const limit = limitRaw ? Number(limitRaw) : 20;
    if (
      !Number.isInteger(page) ||
      page < 1 ||
      !Number.isInteger(limit) ||
      limit < 1 ||
      limit > 100
    ) {
      return NextResponse.json(
        {
          success: false,
          error: {
            code: 'VALIDATION_ERROR',
            message: 'page must be a positive integer and limit must be between 1 and 100',
          },
        },
        { status: 400 },
      );
    }

    const result = await getShifts(
      tenantId,
      applyShiftListScope({ cashierId, status, from, to, page, limit }, scope),
    );

    return NextResponse.json({
      success: true,
      data: result.shifts,
      meta: {
        page,
        limit,
        total: result.total,
        totalPages: Math.ceil(result.total / limit),
        statusCounts: result.statusCounts,
      },
    });
  } catch (error) {
    console.error('GET /api/store/shifts error:', error);
    return NextResponse.json(
      { success: false, error: { code: 'INTERNAL_SERVER_ERROR', message: 'An unexpected error occurred' } },
      { status: 500 },
    );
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

    if (!hasPermission(session.user, PERMISSIONS.STAFF.openShift)) {
      return NextResponse.json(
        { success: false, error: { code: 'FORBIDDEN', message: 'Insufficient permissions' } },
        { status: 403 },
      );
    }

    const body = await request.json();
    const parsed = OpenShiftSchema.safeParse(body);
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

    const shift = await openShift(tenantId, session.user.id, parsed.data.openingFloat);

    // Auto clock-in side-effect — non-blocking
    if (parsed.data.autoClockIn) {
      try {
        const user = await prisma.user.findUnique({
          where: { id: session.user.id },
          select: { clockedInAt: true },
        });
        if (!user?.clockedInAt) {
          await clockIn(tenantId, session.user.id, shift.id);
        }
      } catch (e) {
        console.warn('Auto clock-in failed:', e);
      }
    }

    return NextResponse.json({ success: true, data: shift }, { status: 201 });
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

    if (message.startsWith('CONFLICT:')) {
      return NextResponse.json(
        { success: false, error: { code: 'CONFLICT', message } },
        { status: 409 },
      );
    }

    console.error('POST /api/store/shifts error:', error);
    return NextResponse.json(
      { success: false, error: { code: 'INTERNAL_SERVER_ERROR', message: 'An unexpected error occurred' } },
      { status: 500 },
    );
  }
}
