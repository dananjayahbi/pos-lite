import {
  getEffectivePermissions,
  type PermissionKey,
} from '@/lib/constants/permissions';
import type { UserRole } from '@/generated/prisma/client';

interface UserLike {
  role?: UserRole | undefined;
  permissions?: unknown;
  /** Present on session users assigned a tenant custom role. */
  customRoleId?: string | null | undefined;
}

/**
 * Check a permission against the user's effective set (role defaults plus any
 * explicit overrides). Sessions cache the effective set at login; evaluating
 * the role here keeps newly added permissions working without forcing every
 * signed-in user to log out and back in.
 */
export function hasPermission(user: UserLike | null | undefined, permission: PermissionKey): boolean {
  if (!user) {
    return false;
  }

  // Custom roles define the exact permission set (session already resolved it
  // from the role definition + per-user overrides); do not fold the base
  // compatibility role's defaults back in.
  if (user.customRoleId) {
    return Array.isArray(user.permissions) && user.permissions.includes(permission);
  }

  return getEffectivePermissions(user.role, user.permissions).includes(permission);
}

/**
 * Effective permissions for a session-like user. Session permissions are
 * already resolved at login; custom-role users already carry their exact
 * resolved set, so never fold the compatibility base role's defaults back in.
 */
export function resolveSessionPermissions(user: UserLike | null | undefined): string[] {
  if (!user) return [];
  if (user.customRoleId) {
    return Array.isArray(user.permissions)
      ? user.permissions.filter((entry): entry is string => typeof entry === 'string')
      : [];
  }
  return getEffectivePermissions(user.role, user.permissions);
}

export function requirePermission(user: UserLike | null | undefined, permission: PermissionKey): void {
  if (!hasPermission(user, permission)) {
    throw {
      status: 403,
      message: 'Forbidden: insufficient permissions',
    };
  }
}
