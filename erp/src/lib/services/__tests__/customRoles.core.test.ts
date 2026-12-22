import { describe, expect, it } from 'vitest';
import { getEffectivePermissions } from '@/lib/constants/permissions';
import {
  sanitizeRolePermissions,
  validateCustomRoleName,
} from '@/lib/services/customRoles.core';
import {
  extraPermissions,
  permissionPayloadToSave,
} from '@/lib/services/permissionSet.core';

describe('custom role validation helpers', () => {
  it('drops unknown or duplicate permissions', () => {
    expect(sanitizeRolePermissions(['sale:create', 'nope', 'sale:create', 3])).toEqual([
      'sale:create',
    ]);
  });

  it('validates unique names case-insensitively', () => {
    const existing = [
      {
        id: 'cr_1',
        name: 'Cashier Pro',
        permissions: [],
        createdAt: '',
        updatedAt: '',
      },
    ];
    expect(validateCustomRoleName('cashier pro', existing)).toMatch(/already exists/i);
    expect(validateCustomRoleName('cashier pro', existing, 'cr_1')).toBeNull();
    expect(validateCustomRoleName('X', existing)).toMatch(/at least/i);
  });
});

describe('custom role permission resolution', () => {
  it('uses the custom role permissions instead of the base role defaults', () => {
    const effective = getEffectivePermissions('CASHIER', ['sale:void'], ['sale:create']);
    expect(effective).toEqual(['sale:create', 'sale:void']);
    expect(effective).not.toContain('customer:view');
  });

  it('keeps per-user extras and revokes relative to custom role defaults', () => {
    expect(extraPermissions(['sale:create', 'sale:void'], 'CASHIER', ['sale:create'])).toEqual([
      'sale:void',
    ]);
    expect(
      permissionPayloadToSave(['sale:create'], 'CASHIER', ['sale:create'], ['sale:create']),
    ).toEqual(['!sale:create']);
  });
});
