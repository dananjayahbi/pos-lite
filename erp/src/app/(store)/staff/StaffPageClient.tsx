'use client';

import { useState, useEffect, useCallback, useMemo } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useSession } from 'next-auth/react';
import { useForm } from 'react-hook-form';
import { standardSchemaResolver } from '@hookform/resolvers/standard-schema';
import Link from 'next/link';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Badge } from '@/components/ui/badge';
import { Switch } from '@/components/ui/switch';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { Skeleton } from '@/components/ui/skeleton';
import { Plus, Eye } from 'lucide-react';
import { toast } from 'sonner';
import { CreateStaffSchema } from '@/lib/validators/staff.validators';
import type { CreateStaffInput } from '@/lib/validators/staff.validators';
import { ASSIGNABLE_ROLES, roleLabel, type AssignableRole } from '@/lib/constants/permissions';
import { canAssignRole, canManageStaffRole, grantablePermissions } from '@/lib/auth/staff-authorization';
import { ErrorBoundary } from '@/components/ErrorBoundary';
import { staffDisplayName } from '@/lib/utils/staff-name';
import { describeApiFailure, readJsonBody } from '@/lib/api/safe-response';
import {
  STAFF_LIST_FALLBACK,
  StaffRequestError,
} from '@/lib/staff/staffPageState.core';
import type { CustomRoleWithUsage } from '@/lib/services/customRoles.core';

// ── Types ────────────────────────────────────────────────────────────────────

interface StaffMember {
  id: string;
  email: string;
  role: string;
  customRoleId?: string | null;
  customRoleName?: string | null;
  isActive: boolean;
  fullName: string | null;
  contactNumber: string | null;
  commissionRate: string | null;
  clockedInAt: string | null;
  createdAt: string;
}

function SectionLabel({ children }: { children: React.ReactNode }) {
  return (
    <p className="text-xs font-semibold uppercase tracking-[0.18em] text-sand-ink">{children}</p>
  );
}

// ── Role Badge ───────────────────────────────────────────────────────────────

const ROLE_COLORS: Record<string, string> = {
  OWNER: 'bg-espresso text-pearl',
  MANAGER: 'bg-terracotta text-pearl',
  CASHIER: 'bg-sand text-espresso',
  STOCK_CLERK: 'bg-mist text-espresso',
  // M03-01 (BUG-3): DISPATCH_STAFF was missing here — the badge fell back to
  // the default while the role itself was rejected by the API validator.
  DISPATCH_STAFF: 'bg-pearl text-espresso',
  FACTORY_MANAGER: 'bg-mist text-espresso',
};

// M03-01 (BUG-3): single source of truth — the same constant the API
// validator and the settings editor use, so the two screens cannot disagree.
// (SUPER_ADMIN stays excluded — escalation guard, tests/03 8.7/8.8.)

function RoleBadge({ role, label }: { role: string; label?: string | null | undefined }) {
  return (
    <Badge className={`${ROLE_COLORS[role] ?? 'bg-mist text-espresso'} hover:opacity-90`}>
      {label ?? role.replace('_', ' ')}
    </Badge>
  );
}

// ── Page ─────────────────────────────────────────────────────────────────────

const PAGE_SIZE = 10;

export default function StaffPage({ canManage }: { canManage: boolean }) {
  const queryClient = useQueryClient();
  const { data: sessionData } = useSession();
  const sessionRole = (sessionData?.user?.role as string) ?? '';
  const sessionUserId = sessionData?.user?.id ?? '';
  const sessionCustomRoleId = sessionData?.user?.customRoleId ?? null;
  // ARGUS #346: never offer a role the API would reject.
  const assignableRoles = useMemo(
    () => ASSIGNABLE_ROLES.filter((role) => canAssignRole(sessionRole, role, Boolean(sessionCustomRoleId))),
    [sessionRole, sessionCustomRoleId],
  );
  const sessionGrantable = useMemo(
    () =>
      sessionCustomRoleId
        ? new Set(sessionData?.user?.permissions ?? [])
        : grantablePermissions(sessionRole),
    [sessionRole, sessionCustomRoleId, sessionData?.user?.permissions],
  );
  const { data: rolesResponse } = useQuery<{
    success: boolean;
    data?: { roles: CustomRoleWithUsage[] };
  }>({
    queryKey: ['team-roles'],
    queryFn: async () => {
      const res = await fetch('/api/store/roles');
      const json = await res.json();
      if (!res.ok || !json?.success) {
        throw new Error(json?.error?.message ?? 'Failed to load roles');
      }
      return json as { success: boolean; data?: { roles: CustomRoleWithUsage[] } };
    },
  });
  const customRoles = (rolesResponse?.data?.roles ?? []).filter((role) =>
    role.permissions.every((permission) => sessionGrantable.has(permission)),
  );

  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [roleFilter, setRoleFilter] = useState('ALL');
  const [page, setPage] = useState(1);
  const [dialogOpen, setDialogOpen] = useState(false);
  // ARGUS #346: deactivating a staff member (especially yourself or the owner)
  // is confirmed first; the server also refuses the last active owner.
  const [statusChange, setStatusChange] = useState<{
    member: StaffMember;
    nextActive: boolean;
  } | null>(null);
  // M03-08 (GAP-2): optional initial password for the create dialog.
  const [initialPassword, setInitialPassword] = useState('');

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearch(search), 400);
    return () => clearTimeout(timer);
  }, [search]);

  const queryParams = new URLSearchParams();
  if (debouncedSearch) queryParams.set('search', debouncedSearch);
  if (roleFilter !== 'ALL') queryParams.set('role', roleFilter);

  const { data, isLoading, error, refetch } = useQuery<{
    success: boolean;
    data: StaffMember[];
  }>({
    queryKey: ['staff', debouncedSearch, roleFilter],
    queryFn: async () => {
      const res = await fetch(`/api/store/staff?${queryParams.toString()}`);
      const parsed = await readJsonBody<{
        success: boolean;
        data: StaffMember[];
        error?: { message?: string };
      }>(res);
      if (!res.ok || !parsed.ok || !parsed.value?.success) {
        throw new StaffRequestError(
          describeApiFailure({
            ok: res.ok,
            status: res.status,
            body: parsed.ok ? parsed.value : null,
            fallback: STAFF_LIST_FALLBACK,
          }),
          res.status,
        );
      }
      return parsed.value;
    },
  });

  const staff = data?.data ?? [];

  const totalPages = Math.max(1, Math.ceil(staff.length / PAGE_SIZE));
  const currentPage = Math.min(page, totalPages);
  const pagedStaff = staff.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);

  // ── Toggle Active ──────────────────────────────────────────────────────────

  const toggleMutation = useMutation({
    mutationFn: async ({ id, isActive }: { id: string; isActive: boolean }) => {
      const res = await fetch(`/api/store/staff/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ isActive }),
      });
      if (!res.ok) {
        const err = await res.json();
        throw new Error(err?.error?.message ?? 'Failed to update status');
      }
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['staff'] });
      setStatusChange(null);
      toast.success('Staff status updated');
    },
    onError: (err) => {
      toast.error(err.message);
    },
  });

  // ── Create Staff ───────────────────────────────────────────────────────────

  const form = useForm<CreateStaffInput>({
    resolver: standardSchemaResolver(CreateStaffSchema),
    defaultValues: {
      email: '',
      role: 'CASHIER' as const,
      customRoleId: undefined,
      commissionRate: undefined,
    },
  });

  const createMutation = useMutation({
    mutationFn: async (data: CreateStaffInput) => {
      const res = await fetch('/api/store/staff', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data),
      });
      if (!res.ok) {
        const err = await res.json();
        throw new Error(err?.error?.message ?? 'Failed to create staff member');
      }
      return res.json() as Promise<{ success: boolean; data: { id: string } }>;
    },
    onSuccess: async (created) => {
      // M03-08 (GAP-2): created accounts get an unusable random password
      // server-side; if the operator supplied an initial password, set it
      // through the dedicated route (bumps sessionVersion + audits).
      const password = initialPassword.trim();
      if (password && created?.data?.id) {
        const pwRes = await fetch(`/api/store/staff/${created.data.id}/password`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ newPassword: password }),
        });
        if (!pwRes.ok) {
          const err = await pwRes.json().catch(() => null);
          toast.warning(
            'Staff created, but the initial password was NOT set: ' +
              (err?.error?.message ?? 'unknown error') +
              '. Open the staff member and use Set Password to give them a usable password.',
          );
        } else {
          toast.success('Staff member created with an initial password');
        }
      } else {
        toast.success(
          'Staff member created without a password - use Set Password on their page before first sign-in',
        );
      }
      setInitialPassword('');
      queryClient.invalidateQueries({ queryKey: ['staff'] });
      form.reset();
      setDialogOpen(false);
    },
    onError: (err) => {
      toast.error(err.message);
    },
  });

  const onSubmit = useCallback(
    (data: CreateStaffInput) => createMutation.mutate(data),
    [createMutation],
  );

  const watchedRoleKey = form.watch('customRoleId')
    ? `custom:${form.watch('customRoleId')}`
    : (form.watch('role') ?? 'CASHIER');

  return (
    <div className="space-y-6 p-6 md:p-8">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-2xl font-display font-bold text-espresso">Staff</h1>
          <p className="text-sm text-sand-ink mt-1">
            {isLoading
              ? '...'
              : error
                ? 'Team could not be loaded'
                : `${staff.length} team member${staff.length !== 1 ? 's' : ''}`}
          </p>
        </div>

        {canManage && (
        <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
          <DialogTrigger asChild>
            <Button>
              <Plus className="mr-2 h-4 w-4" />
              New Staff Member
            </Button>
          </DialogTrigger>
          <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
            <DialogHeader>
              <DialogTitle className="font-display">Create Staff Member</DialogTitle>
            </DialogHeader>
            <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-5">
              {/* Personal & access */}
              <div className="space-y-3">
                <SectionLabel>Personal &amp; access</SectionLabel>
                <div className="space-y-2">
                  <Label htmlFor="fullName">Full Name</Label>
                  <Input
                    id="fullName"
                    placeholder="e.g. Nimal Perera"
                    {...form.register('fullName')}
                  />
                  {form.formState.errors.fullName && (
                    <p className="text-sm text-terracotta">
                      {form.formState.errors.fullName.message}
                    </p>
                  )}
                </div>

                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="space-y-2">
                    <Label htmlFor="email">Email *</Label>
                    <Input
                      id="email"
                      type="email"
                      placeholder="staff@example.com"
                      {...form.register('email')}
                    />
                    {form.formState.errors.email && (
                      <p className="text-sm text-terracotta">
                        {form.formState.errors.email.message}
                      </p>
                    )}
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="role">Role *</Label>
                    <input type="hidden" {...form.register('customRoleId')} />
                    <Select
                      value={watchedRoleKey}
                      onValueChange={(val) => {
                        if (val.startsWith('custom:')) {
                          form.setValue('customRoleId', val.slice('custom:'.length), {
                            shouldValidate: true,
                            shouldDirty: true,
                          });
                          form.setValue('role', undefined, { shouldValidate: true });
                        } else {
                          form.setValue('customRoleId', undefined, { shouldDirty: true });
                          form.setValue('role', val as AssignableRole, {
                            shouldValidate: true,
                            shouldDirty: true,
                          });
                        }
                      }}
                    >
                      <SelectTrigger id="role" className="w-full">
                        <SelectValue placeholder="Select role" />
                      </SelectTrigger>
                      <SelectContent
                        position="popper"
                        align="start"
                        sideOffset={4}
                        className="w-[var(--radix-select-trigger-width)] min-w-[var(--radix-select-trigger-width)]"
                      >
                        {assignableRoles.map((r) => (
                          <SelectItem key={r} value={r}>
                            {roleLabel(r)}
                          </SelectItem>
                        ))}
                        {customRoles.map((role) => (
                          <SelectItem key={role.id} value={`custom:${role.id}`}>
                            {role.name} (custom)
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    {form.formState.errors.role && (
                      <p className="text-sm text-terracotta">
                        {form.formState.errors.role.message}
                      </p>
                    )}
                  </div>
                </div>

                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="space-y-2">
                    <Label htmlFor="nic">NIC</Label>
                    <Input
                      id="nic"
                      placeholder="e.g. 912345678V / 199912345678"
                      {...form.register('nic')}
                    />
                    {form.formState.errors.nic && (
                      <p className="text-sm text-terracotta">{form.formState.errors.nic.message}</p>
                    )}
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="contactNumber">Contact Number</Label>
                    <Input
                      id="contactNumber"
                      placeholder="+94XXXXXXXXX"
                      {...form.register('contactNumber')}
                    />
                    {form.formState.errors.contactNumber && (
                      <p className="text-sm text-terracotta">
                        {form.formState.errors.contactNumber.message}
                      </p>
                    )}
                  </div>
                </div>

                <div className="space-y-2">
                  <Label htmlFor="address">Address</Label>
                  <Textarea
                    id="address"
                    placeholder="Street, city, postal code"
                    rows={2}
                    {...form.register('address')}
                  />
                  {form.formState.errors.address && (
                    <p className="text-sm text-terracotta">
                      {form.formState.errors.address.message}
                    </p>
                  )}
                </div>

                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="space-y-2">
                    <Label htmlFor="initialPassword">System Access Password</Label>
                    <Input
                      id="initialPassword"
                      type="password"
                      autoComplete="new-password"
                      placeholder="At least 8 characters"
                      value={initialPassword}
                      onChange={(e) => setInitialPassword(e.target.value)}
                    />
                    <p className="text-xs text-sand-ink">
                      Optional now; the account cannot sign in until a password is set.
                    </p>
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="commissionRate">Commission Rate (%)</Label>
                    <Input
                      id="commissionRate"
                      type="number"
                      step="0.01"
                      min="0"
                      max="100"
                      placeholder="e.g. 5.00"
                      {...form.register('commissionRate', {
                        setValueAs: (value) =>
                          value === '' || value === null || value === undefined
                            ? undefined
                            : String(value),
                      })}
                    />
                    <p className="text-xs text-sand-ink">
                      Applies to sales this staff member handles; 0 or blank means no commission.
                    </p>
                    {form.formState.errors.commissionRate && (
                      <p className="text-sm text-terracotta">
                        {form.formState.errors.commissionRate.message}
                      </p>
                    )}
                  </div>
                </div>
              </div>

              {/* Salary & allowances */}
              <div className="space-y-3 border-t border-mist pt-4">
                <SectionLabel>Salary &amp; allowances</SectionLabel>
                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="space-y-2">
                    <Label htmlFor="basicSalary">Basic Salary (LKR)</Label>
                    <Input
                      id="basicSalary"
                      type="number"
                      step="0.01"
                      min="0"
                      placeholder="e.g. 45000.00"
                      {...form.register('basicSalary')}
                    />
                    <p className="text-xs text-sand-ink">Used for ETF/EPF calculations.</p>
                    {form.formState.errors.basicSalary && (
                      <p className="text-sm text-terracotta">
                        {form.formState.errors.basicSalary.message}
                      </p>
                    )}
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="allowances">Allowances (LKR)</Label>
                    <Input
                      id="allowances"
                      type="number"
                      step="0.01"
                      min="0"
                      placeholder="e.g. 5000.00"
                      {...form.register('allowances')}
                    />
                    {form.formState.errors.allowances && (
                      <p className="text-sm text-terracotta">
                        {form.formState.errors.allowances.message}
                      </p>
                    )}
                  </div>
                </div>
              </div>

              {/* Banking & statutory */}
              <div className="space-y-3 border-t border-mist pt-4">
                <SectionLabel>Banking &amp; statutory</SectionLabel>
                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="space-y-2">
                    <Label htmlFor="bankName">Bank Name</Label>
                    <Input id="bankName" placeholder="e.g. Commercial Bank" {...form.register('bankName')} />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="bankBranch">Branch</Label>
                    <Input id="bankBranch" placeholder="e.g. Colombo 03" {...form.register('bankBranch')} />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="bankAccountNumber">Account Number</Label>
                    <Input
                      id="bankAccountNumber"
                      placeholder="Bank account number"
                      {...form.register('bankAccountNumber')}
                    />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="etfNumber">ETF Number</Label>
                    <Input id="etfNumber" placeholder="ETF number" {...form.register('etfNumber')} />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="epfNumber">EPF Number</Label>
                    <Input id="epfNumber" placeholder="EPF number" {...form.register('epfNumber')} />
                  </div>
                </div>
              </div>

              <Button type="submit" className="w-full" disabled={createMutation.isPending}>
                {createMutation.isPending ? 'Creating...' : 'Create Staff Member'}
              </Button>
            </form>
          </DialogContent>
        </Dialog>
        )}
      </div>

      {/* Filters */}
      <div className="flex flex-wrap items-center gap-3">
        <Input
          placeholder="Search by name or email..."
          value={search}
          onChange={(e) => {
            setSearch(e.target.value);
            setPage(1);
          }}
          className="max-w-sm"
        />
        <Select
          value={roleFilter}
          onValueChange={(value) => {
            setRoleFilter(value);
            setPage(1);
          }}
        >
          <SelectTrigger className="w-52">
            <SelectValue placeholder="All roles" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="ALL">All Roles</SelectItem>
            {ASSIGNABLE_ROLES.map((role) => (
              <SelectItem key={role} value={role}>
                {role.replace(/_/g, ' ')}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {(search || roleFilter !== 'ALL') && (
          <Button
            variant="ghost"
            size="sm"
            className="text-sand-ink hover:text-espresso"
            onClick={() => {
              setSearch('');
              setRoleFilter('ALL');
              setPage(1);
            }}
          >
            Clear filters
          </Button>
        )}
      </div>

      {/* Table */}
      <ErrorBoundary>
      <div className="rounded-lg border border-sand/30 bg-white">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Name</TableHead>
              <TableHead>Email</TableHead>
              <TableHead>Contact Number</TableHead>
              <TableHead>Role</TableHead>
              <TableHead>Status</TableHead>
              <TableHead>Commission Rate</TableHead>
              <TableHead className="text-right">Actions</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {isLoading ? (
              Array.from({ length: 5 }).map((_, i) => (
                <TableRow key={i}>
                  <TableCell><Skeleton className="h-4 w-40" /></TableCell>
                  <TableCell><Skeleton className="h-4 w-40" /></TableCell>
                  <TableCell><Skeleton className="h-4 w-28" /></TableCell>
                  <TableCell><Skeleton className="h-5 w-20" /></TableCell>
                  <TableCell><Skeleton className="h-5 w-10" /></TableCell>
                  <TableCell><Skeleton className="h-4 w-16" /></TableCell>
                  <TableCell><Skeleton className="h-8 w-16 ml-auto" /></TableCell>
                </TableRow>
              ))
            ) : error ? (
              <TableRow>
                <TableCell colSpan={7} className="py-8">
                  <div className="mx-auto max-w-md space-y-3 text-center">
                    <p className="font-medium text-[#9B2226]">Staff list could not be loaded</p>
                    <p className="text-sm text-sand-ink">
                      {error instanceof Error ? error.message : 'Please try again.'}
                    </p>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => {
                        void refetch();
                      }}
                    >
                      Retry
                    </Button>
                  </div>
                </TableCell>
              </TableRow>
            ) : staff.length === 0 ? (
              <TableRow>
                <TableCell colSpan={7} className="text-center py-8 text-sand-ink">
                  No staff members found
                </TableCell>
              </TableRow>
            ) : (
              pagedStaff.map((member) => {
                // ARGUS #1223: a manager may not change an owner/manager account
                // (the API returns 403), so do not offer the action at all.
                const canToggleStatus = canManageStaffRole(
                  sessionRole,
                  member.role,
                  Boolean(sessionCustomRoleId),
                );
                const displayName = member.fullName ?? staffDisplayName(member.email);
                return (
                <TableRow key={member.id}>
                  <TableCell
                    className="max-w-[220px] truncate font-medium"
                    title={displayName}
                  >
                    {displayName}
                  </TableCell>
                  <TableCell
                    className="max-w-[220px] truncate text-sm text-sand-ink"
                    title={member.email}
                  >
                    {member.email}
                  </TableCell>
                  <TableCell className="font-mono text-sm">
                    {member.contactNumber ?? '-'}
                  </TableCell>
                  <TableCell>
                    <RoleBadge role={member.role} label={member.customRoleName} />
                  </TableCell>
                  <TableCell>
                    {canManage ? (
                      <div className="flex flex-col gap-1">
                        <Switch
                          checked={member.isActive}
                          onCheckedChange={(checked) =>
                            setStatusChange({ member, nextActive: checked })
                          }
                          disabled={!canToggleStatus}
                          aria-label={`${
                            member.isActive ? 'Deactivate' : 'Activate'
                          } ${member.fullName ?? staffDisplayName(member.email)}`}
                        />
                        {!canToggleStatus && (
                          <span className="text-[10px] text-mist-ink">
                            Only an owner can change this account
                          </span>
                        )}
                      </div>
                    ) : (
                      <Badge variant={member.isActive ? 'default' : 'secondary'}>
                        {member.isActive ? 'Active' : 'Inactive'}
                      </Badge>
                    )}
                  </TableCell>
                  <TableCell className="font-mono text-sm">
                    {member.commissionRate !== null
                      ? `${Number(member.commissionRate).toFixed(2)}%`
                      : '-'}
                  </TableCell>
                  <TableCell className="text-right">
                    <Button variant="ghost" size="sm" asChild>
                      <Link href={`/staff/${member.id}`}>
                        <Eye className="mr-1.5 h-3.5 w-3.5" />
                        View
                      </Link>
                    </Button>
                  </TableCell>
                </TableRow>
                );
              })
            )}
          </TableBody>
        </Table>
      </div>
      </ErrorBoundary>

      {!isLoading && !error && totalPages > 1 && (
        <div className="flex items-center justify-end gap-2">
          <span className="text-xs text-sand-ink">
            Page {currentPage} of {totalPages} · {staff.length} staff
          </span>
          <Button
            variant="outline"
            size="sm"
            disabled={currentPage <= 1}
            onClick={() => setPage((value) => Math.max(1, value - 1))}
          >
            Previous
          </Button>
          <Button
            variant="outline"
            size="sm"
            disabled={currentPage >= totalPages}
            onClick={() => setPage((value) => Math.min(totalPages, value + 1))}
          >
            Next
          </Button>
        </div>
      )}

      <Dialog
        open={statusChange !== null}
        onOpenChange={(open) => {
          if (!open) setStatusChange(null);
        }}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="font-display text-espresso">
              {statusChange?.nextActive ? 'Activate staff member?' : 'Deactivate staff member?'}
            </DialogTitle>
            <DialogDescription className="font-body text-mist-ink">
              {statusChange?.nextActive
                ? `${statusChange.member.fullName ?? staffDisplayName(statusChange.member.email)} will be able to sign in again.`
                : `${statusChange?.member.fullName ?? (statusChange ? staffDisplayName(statusChange.member.email) : 'This staff member')} will be signed out and blocked from signing in until reactivated.`}
            </DialogDescription>
          </DialogHeader>
          {statusChange && !statusChange.nextActive && (
            <div className="space-y-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 font-body text-xs text-amber-900">
              {statusChange.member.id === sessionUserId && (
                <p>You are deactivating your own account. You will lose access immediately.</p>
              )}
              {statusChange.member.role === 'OWNER' && (
                <p>
                  At least one active owner must remain. The server refuses this change if
                  it would deactivate the last owner.
                </p>
              )}
            </div>
          )}
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => setStatusChange(null)}
              disabled={toggleMutation.isPending}
            >
              Cancel
            </Button>
            <Button
              className={
                statusChange?.nextActive
                  ? 'bg-green-700 text-white hover:bg-green-800'
                  : 'bg-[#9B2226] text-white hover:bg-[#9B2226]/90'
              }
              onClick={() => {
                if (!statusChange) return;
                toggleMutation.mutate({
                  id: statusChange.member.id,
                  isActive: statusChange.nextActive,
                });
              }}
              disabled={toggleMutation.isPending}
            >
              {toggleMutation.isPending
                ? 'Saving…'
                : statusChange?.nextActive
                  ? 'Activate'
                  : 'Deactivate'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
