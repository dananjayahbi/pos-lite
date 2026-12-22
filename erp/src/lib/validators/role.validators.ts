import { z } from 'zod';
import { ALL_PERMISSIONS } from '@/lib/constants/permissions';

const RolePermissionSchema = z
  .string()
  .refine((value) => ALL_PERMISSIONS.includes(value as (typeof ALL_PERMISSIONS)[number]), {
    message: 'Invalid permission value',
  });

export const CreateRoleSchema = z.object({
  name: z.string().trim().min(2, 'Role name must be at least 2 characters').max(60, 'Role name must be 60 characters or fewer'),
  permissions: z.array(RolePermissionSchema).max(ALL_PERMISSIONS.length).default([]),
});

export const UpdateRoleSchema = z
  .object({
    name: z.string().trim().min(2, 'Role name must be at least 2 characters').max(60, 'Role name must be 60 characters or fewer').optional(),
    permissions: z.array(RolePermissionSchema).max(ALL_PERMISSIONS.length).optional(),
  })
  .refine((data) => data.name !== undefined || data.permissions !== undefined, {
    message: 'Provide a name or permissions to update',
  });

export type CreateRoleInput = z.infer<typeof CreateRoleSchema>;
export type UpdateRoleInput = z.infer<typeof UpdateRoleSchema>;
