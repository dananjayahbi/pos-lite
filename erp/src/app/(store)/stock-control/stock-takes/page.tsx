import { auth } from '@/lib/auth';
import { denialRouteFor } from '@/lib/auth/page-guards';
import { redirect } from 'next/navigation';
import { StockTakeList } from '@/components/stock-control/StockTakeList';

export const metadata = {
  title: 'Stock Takes | RuhunuWedagedara',
};

export default async function StockTakesPage() {
  const session = await auth();
  if (!session?.user?.tenantId) redirect(denialRouteFor(session?.user));

  const userPermissions = Array.isArray(session.user.permissions)
    ? session.user.permissions.filter((p): p is string => typeof p === 'string')
    : [];

  return (
    <StockTakeList permissions={userPermissions} userId={session.user.id} />
  );
}
