import { NextResponse } from 'next/server';
import { auth } from '@/lib/auth';
import { hasPermission } from '@/lib/utils/permissions';
import { PERMISSIONS } from '@/lib/constants/permissions';
import { toErrorResponse } from '@/lib/api/error-envelope';
import { UpdateHealthConcernSchema } from '@/lib/validators/health-concern.validators';
import { deleteHealthConcern, updateHealthConcern } from '@/lib/services/healthConcerns.service';

async function requireManage() {
  const session = await auth();
  if (!session?.user?.tenantId) {
    return {
      session: null,
      response: NextResponse.json(
        { success: false, error: { code: 'UNAUTHORIZED', message: 'No tenant associated' } },
        { status: 401 },
      ),
    };
  }
  if (
    !hasPermission(session.user, PERMISSIONS.PRODUCT.createProduct) &&
    !hasPermission(session.user, PERMISSIONS.PRODUCT.editProduct)
  ) {
    return {
      session: null,
      response: NextResponse.json(
        { success: false, error: { code: 'FORBIDDEN', message: 'Insufficient permissions' } },
        { status: 403 },
      ),
    };
  }
  return { session, response: null };
}

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { session, response } = await requireManage();
    if (response) return response;
    if (!session?.user?.tenantId) return NextResponse.json({ success: false }, { status: 401 });
    const { id } = await params;
    const body = await request.json().catch(() => null);
    const parsed = UpdateHealthConcernSchema.safeParse(body);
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
    const concern = await updateHealthConcern(session.user.tenantId, id, parsed.data);
    return NextResponse.json({ success: true, data: concern });
  } catch (error) {
    return toErrorResponse(error, 'health concern update');
  }
}

export async function DELETE(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { session, response } = await requireManage();
    if (response) return response;
    if (!session?.user?.tenantId) return NextResponse.json({ success: false }, { status: 401 });
    const { id } = await params;
    await deleteHealthConcern(session.user.tenantId, id);
    return NextResponse.json({ success: true, data: { deleted: true } });
  } catch (error) {
    return toErrorResponse(error, 'health concern delete');
  }
}
