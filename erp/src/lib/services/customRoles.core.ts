import { ALL_PERMISSIONS, type PermissionKey } from '@/lib/constants/permissions';

export interface CustomRoleDefinition {
  id: string;
  name: string;
  permissions: string[];
  createdAt: string;
  updatedAt: string;
}

export interface CustomRoleWithUsage extends CustomRoleDefinition {
  assignedCount?: number;
}

const KNOWN_PERMISSIONS = new Set<string>(ALL_PERMISSIONS);

export function sanitizeRolePermissions(value: unknown): PermissionKey[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const result: PermissionKey[] = [];
  for (const entry of value) {
    if (typeof entry !== 'string' || !KNOWN_PERMISSIONS.has(entry) || seen.has(entry)) continue;
    seen.add(entry);
    result.push(entry as PermissionKey);
  }
  return result.sort();
}

/**
 * Reads the additive custom-role store from Tenant.settings. Anything malformed
 * or unknown is ignored so existing tenants without the key behave exactly as
 * before (empty list).
 */
export function customRoleNameForId(
  roles: readonly CustomRoleDefinition[],
  roleId: string | null | undefined,
): string | null {
  if (!roleId) return null;
  return roles.find((role) => role.id === roleId)?.name ?? null;
}

export function validateCustomRoleName(
  name: string,
  roles: readonly CustomRoleDefinition[],
  ignoreRoleId?: string,
): string | null {
  const trimmed = name.trim();
  if (trimmed.length < 2) return 'Role name must be at least 2 characters';
  if (trimmed.length > 60) return 'Role name must be 60 characters or fewer';
  const lower = trimmed.toLowerCase();
  if (roles.some((role) => role.id !== ignoreRoleId && role.name.toLowerCase() === lower)) {
    return 'A custom role with this name already exists';
  }
  return null;
}
