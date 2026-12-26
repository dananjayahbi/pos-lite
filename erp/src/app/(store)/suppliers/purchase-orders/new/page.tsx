import { redirect } from 'next/navigation';

import { auth } from '@/lib/auth';
import { denialRouteFor } from '@/lib/auth/page-guards';
import { hasPermission } from '@/lib/utils/permissions';
import { PERMISSIONS } from '@/lib/constants/permissions';
import { CreatePurchaseOrderClient } from '@/components/purchase-order/CreatePurchaseOrderClient';

/**
 * The create form is a client component of its own so this route stays a
 * one-line shell and every field lives in `src/components/purchase-order/`.
 *
 * Sending is an approval action, so the server passes the caller's permission
 * and the form hides "Create Purchase Order" for create-only roles
 * (ARGUS #224).
 */
export default async function NewPurchaseOrderPage() {
  const session = await auth();
  if (!session?.user) redirect('/login');
  if (!session.user.tenantId) redirect(denialRouteFor(session.user));

  // ARGUS #1174: the form shell rendered for roles without supplier access and
  // only the eventual POST returned 403. Gate the page on the same permission
  // the API requires.
  if (!hasPermission(session.user, PERMISSIONS.SUPPLIER.createPurchaseOrder)) {
    redirect('/dashboard');
  }

  const canApprove = hasPermission(session.user, PERMISSIONS.SUPPLIER.approvePurchaseOrder);
  const canCreateSupplier = hasPermission(session.user, PERMISSIONS.SUPPLIER.createSupplier);

  return (
    <CreatePurchaseOrderClient
      canApprove={canApprove}
      canCreateSupplier={canCreateSupplier}
    />
  );
}
