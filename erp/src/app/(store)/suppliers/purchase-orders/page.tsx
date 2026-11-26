import { redirect } from 'next/navigation';

import { auth } from '@/lib/auth';
import { denialRouteFor } from '@/lib/auth/page-guards';
import { hasPermission } from '@/lib/utils/permissions';
import { PERMISSIONS } from '@/lib/constants/permissions';
import { PurchaseOrdersListClient } from '@/components/purchase-order/PurchaseOrdersListClient';

/** Thin shell: the list is a client component in `src/components/purchase-order/`. */
export default async function PurchaseOrdersPage() {
  const session = await auth();
  if (!session?.user) redirect('/login');
  if (!session.user.tenantId) redirect(denialRouteFor(session.user));

  // ARGUS #1174: the page shell used to render for roles the API refuses,
  // leaking the ledger chrome and firing 403 requests. Gate the route itself.
  if (!hasPermission(session.user, PERMISSIONS.SUPPLIER.viewSupplier)) {
    redirect('/dashboard');
  }

  const canApprove = hasPermission(session.user, PERMISSIONS.SUPPLIER.approvePurchaseOrder);

  return <PurchaseOrdersListClient canApprove={canApprove} />;
}
