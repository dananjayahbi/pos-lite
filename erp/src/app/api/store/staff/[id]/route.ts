import { NextResponse } from 'next/server';
import { auth } from '@/lib/auth';
import { hasPermission } from '@/lib/utils/permissions';
import { PERMISSIONS } from '@/lib/constants/permissions';
import { getStaffById, updateStaff } from '@/lib/services/staff.service';
import { UpdateStaffSchema } from '@/lib/validators/staff.validators';
import { toErrorResponse } from '@/lib/api/error-envelope';

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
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

    if (!hasPermission(session.user, PERMISSIONS.STAFF.viewStaff)) {
      return NextResponse.json(
        { success: false, error: { code: 'FORBIDDEN', message: 'Insufficient permissions' } },
        { status: 403 },
      );
    }

    const { id } = await params;
    // ARGUS #341: directory viewers get identity/access data only. Salary,
    // bank and statutory fields need the stronger staff:manage key; the
    // account number is masked when it is not needed for an edit.
    const includeSensitive = hasPermission(session.user, PERMISSIONS.STAFF.manageStaff);
    const staff = await getStaffById(tenantId, id, { includeSensitive });

    return NextResponse.json({ success: true, data: staff });
  } catch (error) {
    const message = error instanceof Error ? error.message : '';

    if (message === 'Staff member not found') {
      return NextResponse.json(
        { success: false, error: { code: 'NOT_FOUND', message } },
        { status: 404 },
      );
    }

    console.error('GET /api/store/staff/[id] error:', error);
    return NextResponse.json(
      { success: false, error: { code: 'INTERNAL_SERVER_ERROR', message: 'An unexpected error occurred' } },
      { status: 500 },
    );
  }
}

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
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

    const { id } = await params;
    const body = await request.json();
    const parsed = UpdateStaffSchema.safeParse(body);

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

    // Every staff PATCH is a management operation (ARGUS #336). Previously
    // only email/role/status/commission were gated, so any signed-in user
    // could change salary, bank details or PII by sending those fields alone.
    if (!hasPermission(session.user, PERMISSIONS.STAFF.manageStaff)) {
      return NextResponse.json(
        { success: false, error: { code: 'FORBIDDEN', message: 'Insufficient permissions' } },
        { status: 403 },
      );
    }

    const wantsPermissionsUpdate = 'permissions' in parsed.data;
    if (wantsPermissionsUpdate && !hasPermission(session.user, PERMISSIONS.STAFF.assignPermissions)) {
      return NextResponse.json(
        {
          success: false,
          error: { code: 'FORBIDDEN', message: 'Insufficient permissions to assign overrides' },
        },
        { status: 403 },
      );
    }

    const staff = await updateStaff(tenantId, id, parsed.data, {
      id: session.user.id,
      role: session.user.role,
      tenantId,
      customRoleId: session.user.customRoleId,
      permissions: session.user.permissions,
    });

    return NextResponse.json({ success: true, data: staff });
  } catch (error) {
    // M03-02: security-relevant audit failures rethrow → toErrorResponse 500
    // (an unaudited privilege change must not report success). M03-06: an
    // email-change collision (P2002) surfaces as a typed 409, never a 500.
    const message = error instanceof Error ? error.message : '';

    if (message === 'Cannot assign SUPER_ADMIN role') {
      return NextResponse.json(
        { success: false, error: { code: 'VALIDATION_ERROR', message } },
        { status: 400 },
      );
    }

    return toErrorResponse(error, 'staff update');
  }
}
