'use client';

import { useMemo } from 'react';
import { useSession } from 'next-auth/react';
import { type PermissionKey } from '@/lib/constants/permissions';
import { resolveSessionPermissions } from '@/lib/utils/permissions';

export function usePermissions() {
  const { data: session, status } = useSession();

  const permissions = useMemo(() => {
    return resolveSessionPermissions(session?.user);
  }, [session?.user]);

  return {
    hasPermission: (permission: PermissionKey) => permissions.includes(permission),
    isLoading: status === 'loading',
  };
}

export type { PermissionKey };
