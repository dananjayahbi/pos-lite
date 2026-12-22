import { redirect } from 'next/navigation';
import { auth } from '@/lib/auth';
import { denialRouteFor } from '@/lib/auth/page-guards';
import { resolveSessionPermissions } from '@/lib/utils/permissions';
import { SettingsHub } from '@/components/settings/SettingsHub';

export const metadata = { title: 'Settings | RuhunuWedagedara' };

export default async function SettingsIndexPage() {
  const session = await auth();
  if (!session?.user?.tenantId) redirect(denialRouteFor(session?.user));

  const permissions = resolveSessionPermissions(session.user);

  return <SettingsHub permissions={permissions} />;
}
