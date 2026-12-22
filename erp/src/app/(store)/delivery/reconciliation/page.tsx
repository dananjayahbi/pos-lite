import { redirect } from 'next/navigation';

import { auth } from '@/lib/auth';
import { denialRouteFor } from '@/lib/auth/page-guards';
import { hasPermission } from '@/lib/utils/permissions';
import { PERMISSIONS } from '@/lib/constants/permissions';
import { isModuleEnabled } from '@/lib/feature-guard';
import { prisma } from '@/lib/prisma';
import { PageContainer } from '@/components/shared/PageContainer';
import { ReconciliationClient } from './ReconciliationClient';

export default async function ReconciliationPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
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
  if (!hasPermission(session.user, PERMISSIONS.DELIVERY.viewReconciliation)) {
    redirect('/dashboard');
  }

  // Single-page flow: the default tab is Statement Check & Settle. Legacy
  // links to ?tab=import or ?tab=compare land on the same combined tab.
  const initialTab: 'check' | 'ledger' = params.tab === 'ledger' ? 'ledger' : 'check';

  return (
    <PageContainer>
      <ReconciliationClient initialTab={initialTab} />
    </PageContainer>
  );
}
