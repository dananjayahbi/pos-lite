import { NextResponse } from 'next/server';
import { auth } from '@/lib/auth';
import { hasPermission } from '@/lib/utils/permissions';
import { PERMISSIONS } from '@/lib/constants/permissions';
import { ApiError } from '@/lib/api/errors';
import { toErrorResponse } from '@/lib/api/error-envelope';
import { CreateRoleSchema } from '@/lib/validators/role.validators';
import { grantablePermissions } from '@/lib/auth/staff-authorization';
import { createCustomRole, listCustomRolesWithUsage } from '@/lib/services/customRoles.service';

function canDefinePermissions(
  actor: { role: string; customRoleId?: string | null; permissions: string[] },
  permissions: string[],
): boolean {
  const grantable = actor.customRoleId
    ? new Set(actor.permissions)
    : grantablePermissions(actor.role);
  return permissions.every((permission) => grantable.has(permission));
}

export async function GET() {
  try {
    const session = await auth();
    if (!session?.user) {
      return NextResponse.json(
        { success: false, error: { code: 'UNAUTHORIZED', message: 'Authentication required' } },
        { status: 401 },
      );
    }
    if (!session.user.tenantId) {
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
    const roles = await listCustomRolesWithUsage(session.user.tenantId);
    return NextResponse.json({ success: true, data: { roles } });
  } catch (error) {
    return toErrorResponse(error, 'custom roles list');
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
    if (!session.user.tenantId) {
      return NextResponse.json(
        { success: false, error: { code: 'UNAUTHORIZED', message: 'No tenant associated' } },
        { status: 401 },
      );
    }
    if (!hasPermission(session.user, PERMISSIONS.STAFF.manageStaff)) {
      return NextResponse.json(
        { success: false, error: { code: 'FORBIDDEN', message: 'Insufficient permissions' } },
        { status: 403 },
      );
    }
    const body = await request.json().catch(() => null);
    const parsed = CreateRoleSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        {
          success: false,
          error: {
            code: 'VALIDATION_ERROR',
            message: parsed.error.issues[0]?.message ?? 'Validation failed',
            details: parsed.error.issues.map((issue) => ({
              path: issue.path.join('.'),
              message: issue.message,
            })),
          },
        },
        { status: 400 },
      );
    }
    if (!canDefinePermissions(session.user, parsed.data.permissions)) {
      throw new ApiError(403, 'FORBIDDEN', 'You cannot grant permissions you do not hold');
    }
    const role = await createCustomRole(session.user.tenantId, parsed.data);
    return NextResponse.json({ success: true, data: role }, { status: 201 });
  } catch (error) {
    return toErrorResponse(error, 'custom role create');
  }
}
