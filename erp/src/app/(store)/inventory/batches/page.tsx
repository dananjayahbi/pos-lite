import { auth } from '@/lib/auth';
import { denialRouteFor } from '@/lib/auth/page-guards';
import { redirect } from 'next/navigation';
import { hasPermission } from '@/lib/utils/permissions';
import { PERMISSIONS } from '@/lib/constants/permissions';
import { BatchListClient } from '@/components/batches/BatchListClient';

export const metadata = {
  title: 'Batches & Expiry | RuhunuWedagedara',
};

export default async function BatchesPage() {
  const session = await auth();
  if (!session?.user?.tenantId) redirect(denialRouteFor(session?.user));

  if (!hasPermission(session.user, PERMISSIONS.BATCH.viewBatch)) {
    redirect('/dashboard');
  }

  return <BatchListClient />;
}
