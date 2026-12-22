import { NextResponse } from 'next/server';
import { auth } from '@/lib/auth';
import { hasPermission } from '@/lib/utils/permissions';
import { PERMISSIONS } from '@/lib/constants/permissions';
import { ApiError } from '@/lib/api/errors';
import { toErrorResponse } from '@/lib/api/error-envelope';
import { UpdateRoleSchema } from '@/lib/validators/role.validators';
import { grantablePermissions } from '@/lib/auth/staff-authorization';
import {
  deleteCustomRole,
  getCustomRoles,
  listCustomRolesWithUsage,
  updateCustomRole,
} from '@/lib/services/customRoles.service';

async function requireManageSession() {
  const session = await auth();
  if (!session?.user) {
    return {
      response: NextResponse.json(
        { success: false, error: { code: 'UNAUTHORIZED', message: 'Authentication required' } },
        { status: 401 },
      ),
      session: null,
    };
  }
  if (!session.user.tenantId) {
    return {
      response: NextResponse.json(
        { success: false, error: { code: 'UNAUTHORIZED', message: 'No tenant associated' } },
        { status: 401 },
      ),
      session: null,
    };
  }
  if (!hasPermission(session.user, PERMISSIONS.STAFF.manageStaff)) {
    return {
      response: NextResponse.json(
        { success: false, error: { code: 'FORBIDDEN', message: 'Insufficient permissions' } },
        { status: 403 },
      ),
      session: null,
    };
  }
  return { response: null, session };
}

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ roleId: string }> },
) {
  try {
    const { response, session } = await requireManageSession();
    if (response) return response;
    if (!session?.user?.tenantId) {
      return NextResponse.json(
        { success: false, error: { code: 'UNAUTHORIZED', message: 'No tenant associated' } },
        { status: 401 },
      );
    }

    const { roleId } = await params;
    const body = await request.json().catch(() => null);
    const parsed = UpdateRoleSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        {
          success: false,
          error: {
            code: 'VALIDATION_ERROR',
            message: parsed.error.issues[0]?.message ?? 'Validation failed',
          },
        },
        { status: 400 },
      );
    }
    if (parsed.data.permissions) {
      const existing = await getCustomRoles(session.user.tenantId);
      const current = existing.find((role) => role.id === roleId);
      if (!current) throw new ApiError(404, 'NOT_FOUND', 'Custom role not found');
      const grantable = session.user.customRoleId
        ? new Set(session.user.permissions)
        : grantablePermissions(session.user.role);
      const existingGrantable = current.permissions.every((permission) => grantable.has(permission));
      const nextGrantable = parsed.data.permissions.every((permission) => grantable.has(permission));
      if (!existingGrantable || !nextGrantable) {
        throw new ApiError(403, 'FORBIDDEN', 'You cannot grant permissions you do not hold');
      }
    }
    const role = await updateCustomRole(session.user.tenantId, roleId, parsed.data);
    return NextResponse.json({ success: true, data: role });
  } catch (error) {
    return toErrorResponse(error, 'custom role update');
  }
}

export async function DELETE(
  _request: Request,
  { params }: { params: Promise<{ roleId: string }> },
) {
  try {
    const { response, session } = await requireManageSession();
    if (response) return response;
    if (!session?.user?.tenantId) {
      return NextResponse.json(
        { success: false, error: { code: 'UNAUTHORIZED', message: 'No tenant associated' } },
        { status: 401 },
      );
    }

    const { roleId } = await params;
    await deleteCustomRole(session.user.tenantId, roleId);
    const roles = await listCustomRolesWithUsage(session.user.tenantId);
    return NextResponse.json({ success: true, data: { roles } });
  } catch (error) {
    return toErrorResponse(error, 'custom role delete');
  }
}
