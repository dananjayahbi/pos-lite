import { auth } from '@/lib/auth';
import { denialRouteFor } from '@/lib/auth/page-guards';
import { prisma } from '@/lib/prisma';
import { redirect } from 'next/navigation';
import { InventoryListClient } from '@/components/inventory/InventoryListClient';

export const metadata = {
  title: 'Inventory | RuhunuWedagedara',
};

export default async function InventoryPage() {
  const session = await auth();
  if (!session?.user?.tenantId) redirect(denialRouteFor(session?.user));

  const totalProducts = await prisma.product.count({
    where: { tenantId: session.user.tenantId, deletedAt: null },
  });

  const userPermissions = Array.isArray(session.user.permissions)
    ? session.user.permissions.filter((p): p is string => typeof p === 'string')
    : [];

  return (
    <InventoryListClient
      initialCount={totalProducts}
      permissions={userPermissions}
    />
  );
}
