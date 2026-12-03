import { auth } from '@/lib/auth';
import { redirect } from 'next/navigation';
import { hasPermission } from '@/lib/utils/permissions';
import { PERMISSIONS } from '@/lib/constants/permissions';
import { BroadcastPageClient } from './BroadcastPageClient';

export default async function BroadcastPage() {
  const session = await auth();

  if (!session?.user) {
    redirect('/login');
  }

  // ARGUS #1217 — gate on the same permission as the send route and the
  // history page. A role-only check let DISPATCH_STAFF open a composer whose
  // audience count/preview reads (and send) all 403.
  if (!hasPermission(session.user, PERMISSIONS.BROADCAST.send)) {
    redirect('/dashboard');
  }

  return <BroadcastPageClient />;
}
