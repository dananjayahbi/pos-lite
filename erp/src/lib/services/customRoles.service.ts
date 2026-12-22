import 'server-only';

import { prisma } from '@/lib/prisma';
import { ApiError } from '@/lib/api/errors';
import {
  sanitizeRolePermissions,
  validateCustomRoleName,
  type CustomRoleDefinition,
  type CustomRoleWithUsage,
} from '@/lib/services/customRoles.core';

function toDefinition(role: {
  id: string;
  name: string;
  permissions: string[];
  createdAt: Date;
  updatedAt: Date;
}): CustomRoleDefinition {
  return {
    id: role.id,
    name: role.name,
    permissions: role.permissions,
    createdAt: role.createdAt.toISOString(),
    updatedAt: role.updatedAt.toISOString(),
  };
}

export async function listCustomRolesWithUsage(tenantId: string): Promise<CustomRoleWithUsage[]> {
  const [roles, usage] = await Promise.all([
    prisma.customRole.findMany({
      where: { tenantId },
      orderBy: { name: 'asc' },
    }),
    prisma.user.groupBy({
      by: ['customRoleId'],
      where: { tenantId, deletedAt: null, customRoleId: { not: null } },
      _count: { _all: true },
    }),
  ]);
  const counts = new Map<string, number>();
  for (const row of usage) {
    if (row.customRoleId) counts.set(row.customRoleId, row._count._all);
  }
  return roles.map((role) => ({
    ...toDefinition(role),
    assignedCount: counts.get(role.id) ?? 0,
  }));
}

export async function getCustomRoles(tenantId: string): Promise<CustomRoleDefinition[]> {
  const roles = await prisma.customRole.findMany({
    where: { tenantId },
    orderBy: { name: 'asc' },
  });
  return roles.map(toDefinition);
}

export async function createCustomRole(
  tenantId: string,
  input: { name: string; permissions: unknown },
): Promise<CustomRoleDefinition> {
  const existing = await prisma.customRole.findMany({
    where: { tenantId },
    select: { id: true, name: true },
  });
  const nameError = validateCustomRoleName(
    input.name,
    existing.map((role) => ({
      id: role.id,
      name: role.name,
      permissions: [],
      createdAt: '',
      updatedAt: '',
    })),
  );
  if (nameError) throw new ApiError(400, 'VALIDATION_ERROR', nameError);

  try {
    const created = await prisma.customRole.create({
      data: {
        tenantId,
        name: input.name.trim(),
        permissions: sanitizeRolePermissions(input.permissions),
      },
    });
    return toDefinition(created);
  } catch (error) {
    if (
      typeof error === 'object' &&
      error !== null &&
      'code' in error &&
      (error as { code?: string }).code === 'P2002'
    ) {
      throw new ApiError(400, 'VALIDATION_ERROR', 'A custom role with this name already exists');
    }
    throw error;
  }
}

export async function updateCustomRole(
  tenantId: string,
  roleId: string,
  input: { name?: string | undefined; permissions?: unknown },
): Promise<CustomRoleDefinition> {
  const current = await prisma.customRole.findFirst({ where: { id: roleId, tenantId } });
  if (!current) throw new ApiError(404, 'NOT_FOUND', 'Custom role not found');

  let nextName = current.name;
  if (input.name !== undefined) {
    const existing = await prisma.customRole.findMany({
      where: { tenantId },
      select: { id: true, name: true },
    });
    const nameError = validateCustomRoleName(
      input.name,
      existing.map((role) => ({
        id: role.id,
        name: role.name,
        permissions: [],
        createdAt: '',
        updatedAt: '',
      })),
      roleId,
    );
    if (nameError) throw new ApiError(400, 'VALIDATION_ERROR', nameError);
    nextName = input.name.trim();
  }

  const nextPermissions =
    input.permissions !== undefined
      ? sanitizeRolePermissions(input.permissions)
      : current.permissions;
  const permissionsChanged =
    JSON.stringify(current.permissions) !== JSON.stringify(nextPermissions);

  try {
    const updated = await prisma.customRole.update({
      where: { id: roleId },
      data: { name: nextName, permissions: nextPermissions },
    });

    // Permission edits must invalidate live sessions so assigned users pick up
    // the new effective set on their next sign-in; a name-only edit does not.
    if (permissionsChanged) {
      await prisma.user.updateMany({
        where: { tenantId, customRoleId: roleId, deletedAt: null },
        data: { sessionVersion: { increment: 1 } },
      });
    }
    return toDefinition(updated);
  } catch (error) {
    if (
      typeof error === 'object' &&
      error !== null &&
      'code' in error &&
      (error as { code?: string }).code === 'P2002'
    ) {
      throw new ApiError(400, 'VALIDATION_ERROR', 'A custom role with this name already exists');
    }
    throw error;
  }
}

export async function deleteCustomRole(tenantId: string, roleId: string): Promise<void> {
  const current = await prisma.customRole.findFirst({
    where: { id: roleId, tenantId },
    select: { id: true },
  });
  if (!current) throw new ApiError(404, 'NOT_FOUND', 'Custom role not found');

  const assigned = await prisma.user.count({
    where: { tenantId, customRoleId: roleId, deletedAt: null },
  });
  if (assigned > 0) {
    throw new ApiError(
      400,
      'ROLE_IN_USE',
      'This role is assigned to one or more team members. Reassign them before deleting it.',
    );
  }
  await prisma.customRole.delete({ where: { id: roleId } });
}
