import { redirect } from 'next/navigation';

import { auth } from '@/lib/auth';
import { denialRouteFor } from '@/lib/auth/page-guards';
import { hasPermission } from '@/lib/utils/permissions';
import { PERMISSIONS } from '@/lib/constants/permissions';
import { PurchaseOrderDetailClient } from '@/components/purchase-order/PurchaseOrderDetailClient';

/**
 * The detail view is a client component of its own so this route stays a thin
 * shell and every piece lives in `src/components/purchase-order/`.
 */
export default async function PurchaseOrderDetailPage({
  params,
}: {
  params: Promise<{ poId: string }>;
}) {
  const { poId } = await params;
  const session = await auth();
  if (!session?.user) redirect('/login');
  if (!session.user.tenantId) redirect(denialRouteFor(session.user));

  // ARGUS #1174: the detail shell rendered for roles the API refuses. Gate it
  // on the same permission the detail API requires.
  if (!hasPermission(session.user, PERMISSIONS.SUPPLIER.viewSupplier)) {
    redirect('/dashboard');
  }

  const canApprove = hasPermission(session.user, PERMISSIONS.SUPPLIER.approvePurchaseOrder);
  const canSettle = hasPermission(session.user, PERMISSIONS.PAYMENT_ACCOUNT.settlePurchaseOrder);

  return <PurchaseOrderDetailClient poId={poId} canApprove={canApprove} canSettle={canSettle} />;
}
