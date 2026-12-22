import { PERMISSIONS } from '@/lib/constants/permissions';
import { resolveSessionPermissions } from '@/lib/utils/permissions';
import type { UserRole } from '@/generated/prisma/client';
import {
  resolveShiftAccessScope,
  type ShiftAccessScope,
} from '@/lib/shifts/shift-access-scope';

interface ShiftAccessUser {
  id: string;
  role?: UserRole | undefined;
  permissions?: unknown;
  customRoleId?: string | null | undefined;
}

/**
 * Server-side adapter for `resolveShiftAccessScope`: resolves the session's
 * shift capabilities and management signals once so every shift route/page
 * applies the same scope.
 */
export function resolveShiftAccessForUser(user: ShiftAccessUser): ShiftAccessScope {
  const permissions = resolveSessionPermissions(user);
  const has = (permission: string) => permissions.includes(permission);

  return resolveShiftAccessScope({
    canAccessShifts:
      has(PERMISSIONS.STAFF.viewShift) ||
      has(PERMISSIONS.STAFF.openShift) ||
      has(PERMISSIONS.STAFF.closeShift),
    role: user.role,
    canViewSaleHistory: has(PERMISSIONS.SALE.viewSaleHistory),
    userId: user.id,
  });
}
