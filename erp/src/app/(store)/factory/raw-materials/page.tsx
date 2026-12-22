import { auth } from '@/lib/auth';
import { denialRouteFor } from '@/lib/auth/page-guards';
import { redirect } from 'next/navigation';
import { hasPermission } from '@/lib/utils/permissions';
import { PERMISSIONS } from '@/lib/constants/permissions';
import { resolveSessionPermissions } from '@/lib/utils/permissions';
import { RawMaterialListClient } from '@/components/raw-materials/RawMaterialListClient';

export const metadata = {
  title: 'Raw Materials | RuhunuWedagedara',
};

export default async function RawMaterialsPage() {
  const session = await auth();
  if (!session?.user?.tenantId) redirect(denialRouteFor(session?.user));

  if (!hasPermission(session.user, PERMISSIONS.RAW_MATERIAL.viewRawMaterial)) {
    redirect('/dashboard');
  }

  const permissions = resolveSessionPermissions(session.user);

  return <RawMaterialListClient permissions={permissions} />;
}
