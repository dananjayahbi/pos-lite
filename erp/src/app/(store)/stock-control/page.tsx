import Link from 'next/link';
import { auth } from '@/lib/auth';
import { denialRouteFor, hasPermissionPage } from '@/lib/auth/page-guards';
import { redirect } from 'next/navigation';
import { ShieldX } from 'lucide-react';
import { StockControlDashboard } from '@/components/stock-control/StockControlDashboard';
import { ErrorBoundary } from '@/components/ErrorBoundary';
import { PERMISSIONS } from '@/lib/constants/permissions';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';

export const metadata = {
  title: 'Stock Control | RuhunuWedagedara',
};

export default async function StockControlPage() {
  const session = await auth();
  if (!session?.user?.tenantId) redirect(denialRouteFor(session?.user));

  const userPermissions = Array.isArray(session.user.permissions)
    ? session.user.permissions.filter((p): p is string => typeof p === 'string')
    : [];

  // ARGUS #1159: the hub used to render live stock counts and movement rows to
  // any signed-in role and then offer a dead-end banner link. Gate the route
  // with the same `stock:view` permission the sub-pages and APIs enforce, and
  // return the same denial card those pages show.
  if (!hasPermissionPage(session.user, PERMISSIONS.STOCK.viewStock)) {
    return (
      <div className="flex min-h-[60vh] items-center justify-center p-8">
        <Card className="max-w-md">
          <CardContent className="flex flex-col items-center gap-4 pt-6 text-center">
            <ShieldX className="h-12 w-12 text-mist-ink" />
            <h2 className="font-display text-xl text-espresso">Access Denied</h2>
            <p className="text-sm text-mist-ink">
              You don&apos;t have permission to view stock data.
            </p>
            <Button variant="outline" asChild>
              <Link href="/dashboard">Back to Dashboard</Link>
            </Button>
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <ErrorBoundary>
      <StockControlDashboard permissions={userPermissions} />
    </ErrorBoundary>
  );
}
