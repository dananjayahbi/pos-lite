import { redirect } from 'next/navigation';

import { auth } from '@/lib/auth';
import { denialRouteFor } from '@/lib/auth/page-guards';
import { hasPermission } from '@/lib/utils/permissions';
import { PERMISSIONS } from '@/lib/constants/permissions';
import { isModuleEnabled } from '@/lib/feature-guard';
import { prisma } from '@/lib/prisma';
import { CourierSettingsForm } from '@/components/delivery/settings/CourierSettingsForm';
import { PageContainer } from '@/components/shared/PageContainer';

export const metadata = { title: 'Courier Settings | RuhunuWedagedara' };

export default async function DeliverySettingsPage() {
  const session = await auth();
  if (!session?.user) redirect('/login');
  const tenantId = session.user.tenantId;
  if (!tenantId) redirect(denialRouteFor(session.user));

  const tenant = await prisma.tenant.findUnique({
    where: { id: tenantId },
    select: { settings: true },
  });
  if (!isModuleEnabled((tenant?.settings ?? {}) as Record<string, unknown>, 'delivery')) {
    redirect('/dashboard');
  }
  if (!hasPermission(session.user, PERMISSIONS.DELIVERY.manageCourierSettings)) {
    redirect('/dashboard');
  }

  return (
    <PageContainer maxWidth="md">
      <CourierSettingsForm />
    </PageContainer>
  );
}
