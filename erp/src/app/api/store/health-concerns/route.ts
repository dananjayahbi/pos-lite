import { NextResponse } from 'next/server';
import { auth } from '@/lib/auth';
import { hasPermission } from '@/lib/utils/permissions';
import { PERMISSIONS } from '@/lib/constants/permissions';
import { toErrorResponse } from '@/lib/api/error-envelope';
import { CreateHealthConcernSchema } from '@/lib/validators/health-concern.validators';
import { createHealthConcern, listHealthConcerns } from '@/lib/services/healthConcerns.service';

export async function GET() {
  try {
    const session = await auth();
    if (!session?.user?.tenantId) {
      return NextResponse.json(
        { success: false, error: { code: 'UNAUTHORIZED', message: 'No tenant associated' } },
        { status: 401 },
      );
    }
    if (!hasPermission(session.user, PERMISSIONS.PRODUCT.viewProduct)) {
      return NextResponse.json(
        { success: false, error: { code: 'FORBIDDEN', message: 'Insufficient permissions' } },
        { status: 403 },
      );
    }
    const concerns = await listHealthConcerns(session.user.tenantId);
    return NextResponse.json({ success: true, data: { concerns } });
  } catch (error) {
    return toErrorResponse(error, 'health concerns list');
  }
}

export async function POST(request: Request) {
  try {
    const session = await auth();
    if (!session?.user?.tenantId) {
      return NextResponse.json(
        { success: false, error: { code: 'UNAUTHORIZED', message: 'No tenant associated' } },
        { status: 401 },
      );
    }
    if (
      !hasPermission(session.user, PERMISSIONS.PRODUCT.createProduct) &&
      !hasPermission(session.user, PERMISSIONS.PRODUCT.editProduct)
    ) {
      return NextResponse.json(
        { success: false, error: { code: 'FORBIDDEN', message: 'Insufficient permissions' } },
        { status: 403 },
      );
    }
    const body = await request.json().catch(() => null);
    const parsed = CreateHealthConcernSchema.safeParse(body);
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
    const concern = await createHealthConcern(session.user.tenantId, parsed.data);
    return NextResponse.json({ success: true, data: concern }, { status: 201 });
  } catch (error) {
    return toErrorResponse(error, 'health concern create');
  }
}
