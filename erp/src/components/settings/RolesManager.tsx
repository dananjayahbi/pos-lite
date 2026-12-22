'use client';

import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Plus, Pencil, Trash2 } from 'lucide-react';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import {
  ASSIGNABLE_ROLES,
  PERMISSIONS,
  ROLE_PERMISSIONS,
  roleLabel,
  type PermissionKey,
} from '@/lib/constants/permissions';
import { grantablePermissions } from '@/lib/auth/staff-authorization';
import { permissionLabel } from '@/lib/services/permissionGrid.core';
import type { CustomRoleWithUsage } from '@/lib/services/customRoles.core';

const GROUP_LABELS: Record<keyof typeof PERMISSIONS, string> = {
  SALE: 'Sales',
  DISCOUNT: 'Discounts',
  PRODUCT: 'Products',
  CUSTOMER: 'Customers',
  BROADCAST: 'Broadcast',
  STOCK: 'Stock',
  SUPPLIER: 'Suppliers',
  STAFF: 'Staff',
  PAYROLL: 'Payroll',
  REPORT: 'Reports',
  SETTINGS: 'Settings',
  PROMOTION: 'Promotions',
  BILLING: 'Billing',
  EXPENSE: 'Expenses',
  PETTY_CASH: 'Petty Cash',
  PAYMENT_ACCOUNT: 'Payment Accounts',
  APPOINTMENT: 'Appointments',
  DELIVERY: 'Delivery & Courier',
  RAW_MATERIAL: 'Raw Materials',
  FACTORY: 'Factory',
  BOM: 'Bill of Materials',
  RAW_MATERIAL_ALERT: 'Raw Material Alerts',
  BATCH: 'Batches & Expiry',
};

const PERMISSION_GROUPS = (
  Object.entries(PERMISSIONS) as Array<[keyof typeof PERMISSIONS, Record<string, string>]>
).map(([group, entries]) => ({
  group,
  label: GROUP_LABELS[group] ?? group,
  permissions: Object.values(entries),
}));

interface RolesManagerProps {
  canSave: boolean;
  actorRole: string;
  actorIsCustomRole?: boolean | undefined;
  actorPermissions?: string[] | undefined;
}

interface RolesResponse {
  success: boolean;
  data?: { roles?: CustomRoleWithUsage[] };
  error?: { message?: string };
}

export function RolesManager({
  canSave,
  actorRole,
  actorIsCustomRole = false,
  actorPermissions,
}: RolesManagerProps) {
  const queryClient = useQueryClient();
  const { data, isLoading, isError, error, refetch, isFetching } = useQuery<RolesResponse>({
    queryKey: ['team-roles'],
    queryFn: async () => {
      const res = await fetch('/api/store/roles');
      const json = (await res.json().catch(() => null)) as RolesResponse | null;
      if (!res.ok || !json?.success) {
        throw new Error(json?.error?.message ?? `Failed to load roles (${res.status})`);
      }
      return json;
    },
  });

  const roles = data?.data?.roles ?? [];
  const grantable = useMemo(
    () =>
      actorIsCustomRole && actorPermissions
        ? new Set(actorPermissions)
        : grantablePermissions(actorRole),
    [actorRole, actorIsCustomRole, actorPermissions],
  );

  const [dialogOpen, setDialogOpen] = useState(false);
  const [editingRole, setEditingRole] = useState<CustomRoleWithUsage | null>(null);
  const [name, setName] = useState('');
  const [selectedPermissions, setSelectedPermissions] = useState<string[]>([]);
  const [permissionSearch, setPermissionSearch] = useState('');

  const saveMutation = useMutation({
    mutationFn: async () => {
      const payload = { name: name.trim(), permissions: selectedPermissions };
      const url = editingRole ? `/api/store/roles/${editingRole.id}` : '/api/store/roles';
      const res = await fetch(url, {
        method: editingRole ? 'PATCH' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const json = (await res.json().catch(() => null)) as RolesResponse | null;
      if (!res.ok || !json?.success) {
        throw new Error(json?.error?.message ?? 'Failed to save role');
      }
      return json;
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['team-roles'] });
      void queryClient.invalidateQueries({ queryKey: ['staff'] });
      toast.success(editingRole ? 'Role updated' : 'Role created');
      setDialogOpen(false);
      setEditingRole(null);
    },
    onError: (mutationError: Error) => {
      toast.error(mutationError.message);
    },
  });

  const deleteMutation = useMutation({
    mutationFn: async (roleId: string) => {
      const res = await fetch(`/api/store/roles/${roleId}`, { method: 'DELETE' });
      const json = (await res.json().catch(() => null)) as RolesResponse | null;
      if (!res.ok || !json?.success) {
        throw new Error(json?.error?.message ?? 'Failed to delete role');
      }
      return json;
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['team-roles'] });
      void queryClient.invalidateQueries({ queryKey: ['staff'] });
      toast.success('Role deleted');
    },
    onError: (mutationError: Error) => {
      toast.error(mutationError.message);
    },
  });

  const visibleGroups = useMemo(() => {
    const term = permissionSearch.trim().toLowerCase();
    if (!term) return PERMISSION_GROUPS;
    return PERMISSION_GROUPS.map((group) => ({
      ...group,
      permissions: group.permissions.filter((permission) => {
        const label = permissionLabel(permission).toLowerCase();
        return permission.toLowerCase().includes(term) || label.includes(term);
      }),
    })).filter((group) => group.permissions.length > 0);
  }, [permissionSearch]);

  function openCreate() {
    setEditingRole(null);
    setName('');
    setSelectedPermissions([]);
    setPermissionSearch('');
    setDialogOpen(true);
  }

  function openEdit(role: CustomRoleWithUsage) {
    setEditingRole(role);
    setName(role.name);
    setSelectedPermissions([...role.permissions]);
    setPermissionSearch('');
    setDialogOpen(true);
  }

  function togglePermission(permission: string) {
    if (!grantable.has(permission)) return;
    setSelectedPermissions((current) =>
      current.includes(permission)
        ? current.filter((entry) => entry !== permission)
        : [...current, permission],
    );
  }

  return (
    <Card className="border-mist">
      <CardHeader className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <CardTitle className="font-display text-espresso">Roles</CardTitle>
          <CardDescription>
            Create custom roles by choosing the permissions they grant. Built-in roles stay
            available and unchanged.
          </CardDescription>
        </div>
        {canSave && (
          <Button type="button" onClick={openCreate} className="gap-1.5">
            <Plus className="h-4 w-4" />
            Create role
          </Button>
        )}
      </CardHeader>
      <CardContent className="space-y-5">
        <div>
          <p className="text-sand-ink mb-2 text-xs font-semibold uppercase tracking-wide">
            Built-in roles
          </p>
          <div className="flex flex-wrap gap-2">
            {ASSIGNABLE_ROLES.map((role) => (
              <span
                key={role}
                className="border-mist bg-linen/40 text-espresso inline-flex items-center gap-2 rounded-full border px-3 py-1 text-xs"
              >
                {roleLabel(role)}
                <span className="text-mist-ink">
                  {ROLE_PERMISSIONS[role].length} permissions
                </span>
              </span>
            ))}
          </div>
        </div>

        <div>
          <p className="text-sand-ink mb-2 text-xs font-semibold uppercase tracking-wide">
            Custom roles
          </p>
          {isLoading ? (
            <div className="grid gap-3 sm:grid-cols-2">
              <Skeleton className="h-20 w-full" />
              <Skeleton className="h-20 w-full" />
            </div>
          ) : isError ? (
            <div className="flex flex-wrap items-center gap-3 text-sm text-[#9B2226]">
              <span>{error instanceof Error ? error.message : 'Roles could not be loaded'}</span>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => void refetch()}
                disabled={isFetching}
              >
                {isFetching ? 'Retrying...' : 'Retry'}
              </Button>
            </div>
          ) : roles.length === 0 ? (
            <p className="border-mist text-mist-ink rounded-lg border border-dashed p-4 text-sm">
              No custom roles yet. Use Create role to add one.
            </p>
          ) : (
            <div className="grid gap-3 sm:grid-cols-2">
              {roles.map((role) => (
                <div
                  key={role.id}
                  className="border-mist flex items-start justify-between gap-3 rounded-lg border bg-white p-3"
                >
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="text-espresso truncate text-sm font-semibold">{role.name}</p>
                      <Badge variant="secondary" className="bg-linen text-espresso text-[10px]">
                        {role.permissions.length} permissions
                      </Badge>
                      {(role.assignedCount ?? 0) > 0 && (
                        <Badge variant="secondary" className="text-[10px]">
                          {role.assignedCount} assigned
                        </Badge>
                      )}
                    </div>
                    <p className="text-mist-ink mt-1 line-clamp-2 text-xs">
                      {role.permissions.length > 0
                        ? role.permissions.slice(0, 3).map(permissionLabel).join(', ') +
                          (role.permissions.length > 3
                            ? ` +${role.permissions.length - 3} more`
                            : '')
                        : 'No permissions selected'}
                    </p>
                  </div>
                  {canSave && (
                    <div className="flex shrink-0 items-center gap-1">
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        aria-label={`Edit ${role.name}`}
                        onClick={() => openEdit(role)}
                        className="h-8 w-8"
                      >
                        <Pencil className="h-3.5 w-3.5" />
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        aria-label={`Delete ${role.name}`}
                        disabled={deleteMutation.isPending}
                        onClick={() => {
                          if (
                            window.confirm(
                              `Delete the custom role "${role.name}"? This cannot be undone.`,
                            )
                          ) {
                            deleteMutation.mutate(role.id);
                          }
                        }}
                        className="text-terracotta hover:text-[#9B2226] h-8 w-8"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      </CardContent>

      <Dialog
        open={dialogOpen}
        onOpenChange={(open) => {
          if (!open) {
            setDialogOpen(false);
            setEditingRole(null);
          }
        }}
      >
        <DialogContent className="sm:max-w-3xl">
          <DialogHeader>
            <DialogTitle className="font-display text-espresso">
              {editingRole ? `Edit role: ${editingRole.name}` : 'Create role'}
            </DialogTitle>
            <DialogDescription>
              Choose a name and the permissions this role grants. Members assigned the role get
              exactly these permissions (plus any per-user overrides).
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="custom-role-name">Role name *</Label>
              <Input
                id="custom-role-name"
                value={name}
                onChange={(event) => setName(event.target.value)}
                placeholder="e.g. Senior Cashier"
                maxLength={60}
              />
            </div>

            <div className="flex flex-wrap items-end gap-2">
              <div className="min-w-48 flex-1">
                <Label htmlFor="custom-role-permission-search" className="text-sm text-sand-ink">
                  Search permissions
                </Label>
                <Input
                  id="custom-role-permission-search"
                  type="search"
                  value={permissionSearch}
                  onChange={(event) => setPermissionSearch(event.target.value)}
                  placeholder="Search by name or key..."
                  className="mt-1"
                />
              </div>
              <Badge variant="secondary" className="bg-linen text-espresso">
                {selectedPermissions.length} selected
              </Badge>
            </div>

            <div className="max-h-[50vh] space-y-3 overflow-y-auto pr-1">
              {visibleGroups.length === 0 ? (
                <p className="border-mist text-mist-ink rounded-lg border p-4 text-sm">
                  No permissions match your search.
                </p>
              ) : (
                visibleGroups.map((group) => (
                  <div key={group.group} className="border-mist rounded-lg border p-3">
                    <p className="font-display text-espresso mb-2 font-semibold">
                      {group.label}{' '}
                      <span className="text-sand-ink text-xs font-normal">
                        ({group.permissions.length})
                      </span>
                    </p>
                    <div className="grid gap-2 md:grid-cols-2">
                      {group.permissions.map((permission) => {
                        const allowed = grantable.has(permission);
                        const checked = selectedPermissions.includes(permission);
                        return (
                          <label
                            key={permission}
                            className={`flex items-start gap-2 rounded-md border p-2 text-sm ${
                              allowed
                                ? 'border-mist bg-white'
                                : 'border-mist/60 bg-linen/30 opacity-60'
                            }`}
                          >
                            <Checkbox
                              checked={checked}
                              disabled={!allowed}
                              onCheckedChange={() => togglePermission(permission)}
                              aria-label={permissionLabel(permission)}
                            />
                            <span>
                              <span className="text-espresso block text-xs font-medium">
                                {permissionLabel(permission)}
                              </span>
                              {!allowed && (
                                <span className="text-mist-ink text-[10px]">
                                  Not grantable by your role
                                </span>
                              )}
                            </span>
                          </label>
                        );
                      })}
                    </div>
                  </div>
                ))
              )}
            </div>

            <div className="flex justify-end gap-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => setDialogOpen(false)}
                disabled={saveMutation.isPending}
              >
                Cancel
              </Button>
              <Button
                type="button"
                onClick={() => saveMutation.mutate()}
                disabled={saveMutation.isPending || name.trim().length < 2}
              >
                {saveMutation.isPending
                  ? 'Saving...'
                  : editingRole
                    ? 'Save role'
                    : 'Create role'}
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </Card>
  );
}
