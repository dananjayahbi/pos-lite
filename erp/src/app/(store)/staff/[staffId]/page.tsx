'use client';

import { useState, useCallback, useEffect, use, useMemo } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { standardSchemaResolver } from '@hookform/resolvers/standard-schema';
import { useSession } from 'next-auth/react';
import Link from 'next/link';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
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
import { ArrowLeft, LogOut, Pencil, KeyRound } from 'lucide-react';
import { toast } from 'sonner';
import { UpdateStaffSchema } from '@/lib/validators/staff.validators';
import { PERMISSIONS } from '@/lib/constants/permissions';
import { usePermissions } from '@/hooks/usePermissions';
import { canResetStaffPassword, assignableRolesFor } from '@/lib/auth/staff-authorization';
import { validateStaffPassword } from '@/lib/staff/passwordValidation.core';
import { formatRupee, formatShortDate, formatShortDateTime, formatShortTime } from '@/lib/format';
import { getCommissionRecordStatus } from '@/lib/services/commissionSummary.core';
import { maskBankAccountNumber } from '@/lib/services/staffPrivacy.core';
import { TimeClockHistoryPanel } from '@/components/staff/TimeClockHistoryPanel';
import { StaffDocumentDownloadButton } from '@/components/staff/StaffDocumentDownloadButton';
import { staffDisplayName } from '@/lib/utils/staff-name';
import { extraPermissions } from '@/lib/services/permissionSet.core';
import { describeApiFailure, readJsonBody } from '@/lib/api/safe-response';
import {
  STAFF_DETAIL_FALLBACK,
  StaffRequestError,
  classifyStaffDetailFailure,
  staffDetailErrorTitle,
} from '@/lib/staff/staffPageState.core';
import type { UpdateStaffInput } from '@/lib/validators/staff.validators';


// ── Types ────────────────────────────────────────────────────────────────────

interface StaffDetail {
  id: string;
  email: string;
  role: string;
  customRoleId?: string | null;
  customRoleName?: string | null;
  isActive: boolean;
  permissions: string[];
  commissionRate: string | null;
  clockedInAt: string | null;
  lastLoginAt: string | null;
  createdAt: string;
  fullName: string | null;
  nic: string | null;
  contactNumber: string | null;
  address: string | null;
  basicSalary: string | null;
  allowances: string | null;
  bankName: string | null;
  bankBranch: string | null;
  bankAccountNumber: string | null;
  etfNumber: string | null;
  epfNumber: string | null;
}

function displayName(staff: Pick<StaffDetail, 'email' | 'fullName'>): string {
  return staff.fullName?.trim() || staffDisplayName(staff.email);
}

function DetailItem({
  label,
  value,
  className,
}: {
  label: string;
  value: string;
  className?: string;
}) {
  return (
    <div className={className}>
      <p className="text-xs uppercase tracking-wide text-sand-ink mb-1">{label}</p>
      <p className="text-sm text-espresso whitespace-pre-wrap">{value}</p>
    </div>
  );
}

function currentMonth(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
}

function formatDateTime(iso: string | null | undefined): string {
  return formatShortDateTime(iso);
}

type Tab = 'profile' | 'commission' | 'timeclock';

// ── Role Badge ───────────────────────────────────────────────────────────────

const ROLE_COLORS: Record<string, string> = {
  OWNER: 'bg-espresso text-pearl',
  MANAGER: 'bg-terracotta text-pearl',
  CASHIER: 'bg-sand text-espresso',
  STOCK_CLERK: 'bg-mist text-espresso',
  FACTORY_MANAGER: 'bg-mist text-espresso',
};

const OWNER_ASSIGNABLE_ROLES = ['OWNER', 'MANAGER', 'CASHIER', 'STOCK_CLERK', 'FACTORY_MANAGER'] as const;
type AssignableRole = (typeof OWNER_ASSIGNABLE_ROLES)[number];

function RoleBadge({ role, label }: { role: string; label?: string | null | undefined }) {
  return (
    <Badge className={`${ROLE_COLORS[role] ?? 'bg-mist text-espresso'} hover:opacity-90`}>
      {label ?? role.replace('_', ' ')}
    </Badge>
  );
}

// ── Page ─────────────────────────────────────────────────────────────────────

export default function StaffDetailPage({
  params,
}: {
  params: Promise<{ staffId: string }>;
}) {
  const { staffId } = use(params);
  const queryClient = useQueryClient();
  const { data: sessionData } = useSession();
  const { hasPermission } = usePermissions();

  const sessionRole = (sessionData?.user?.role as string) ?? '';
  const sessionUserId = sessionData?.user?.id ?? '';
  // ARGUS #1221: every hook must run before the loading/error/not-found early
  // returns. This `useMemo` used to sit below them, so the first data render
  // ran one hook more than the skeleton render and React threw, crashing every
  // staff detail page before the profile could paint.
  // ARGUS #346: an editor only sees roles their own role may assign.
  const editableRoles = useMemo(
    () => assignableRolesFor(sessionRole) as AssignableRole[],
    [sessionRole],
  );

  const [activeTab, setActiveTab] = useState<Tab>('profile');
  const [editOpen, setEditOpen] = useState(false);
  const [passwordOpen, setPasswordOpen] = useState(false);
  const [month, setMonth] = useState(currentMonth);

  const { data, isLoading, error, refetch } = useQuery<{
    success: boolean;
    data: StaffDetail;
  }>({
    queryKey: ['staff-detail', staffId],
    queryFn: async () => {
      const res = await fetch(`/api/store/staff/${staffId}`);
      const parsed = await readJsonBody<{
        success: boolean;
        data: StaffDetail;
        error?: { message?: string };
      }>(res);
      if (!res.ok || !parsed.ok || !parsed.value?.success) {
        throw new StaffRequestError(
          describeApiFailure({
            ok: res.ok,
            status: res.status,
            body: parsed.ok ? parsed.value : null,
            fallback: STAFF_DETAIL_FALLBACK,
          }),
          res.status,
        );
      }
      return parsed.value;
    },
  });

  const staffMember = data?.data;

  const handleSuccess = useCallback(() => {
    queryClient.invalidateQueries({ queryKey: ['staff-detail', staffId] });
    queryClient.invalidateQueries({ queryKey: ['staff'] });
  }, [queryClient, staffId]);

  const tabs: { key: Tab; label: string }[] = [
    { key: 'profile', label: 'Profile' },
    { key: 'commission', label: 'Commission History' },
    { key: 'timeclock', label: 'Time Clock' },
  ];

  if (isLoading) {
    return (
      <div className="space-y-6 p-6 md:p-8">
        <Skeleton className="h-8 w-48" />
        <Skeleton className="h-32 w-full" />
      </div>
    );
  }

  if (error) {
    const status = error instanceof StaffRequestError ? error.status : 500;
    const kind = classifyStaffDetailFailure(status);
    return (
      <div className="mx-auto max-w-md space-y-4 py-20 text-center">
        <p className="font-display text-xl font-bold text-espresso">
          {staffDetailErrorTitle(kind)}
        </p>
        <p className="text-sm text-sand-ink">
          {kind === 'not-found'
            ? 'This staff member does not exist in this store or has been removed.'
            : error instanceof Error
              ? error.message
              : 'Please try again.'}
        </p>
        <div className="flex justify-center gap-2">
          {kind !== 'not-found' && (
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                void refetch();
              }}
            >
              Retry
            </Button>
          )}
          <Button variant="outline" asChild>
            <Link href="/staff">Back to Staff</Link>
          </Button>
        </div>
      </div>
    );
  }

  if (!staffMember) {
    return (
      <div className="text-center py-20 text-sand-ink">
        <p>Staff member not found</p>
        <Button variant="outline" asChild className="mt-4">
          <Link href="/staff">Back to Staff</Link>
        </Button>
      </div>
    );
  }

  // ARGUS #339: same gate as the API (staff:manage) plus the role hierarchy —
  // a manager must not reset an OWNER/manager above them.
  const canSetPassword =
    hasPermission(PERMISSIONS.STAFF.manageStaff) &&
    canResetStaffPassword(
      sessionRole,
      staffMember.role,
      Boolean(sessionData?.user?.customRoleId),
    );

  return (
    <div className="space-y-6 p-6 md:p-8">
      {/* Breadcrumb */}
      <Button variant="ghost" size="sm" asChild>
        <Link href="/staff">
          <ArrowLeft className="mr-2 h-4 w-4" />
          Staff
        </Link>
      </Button>

      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-3">
            <h1 className="text-2xl font-display font-bold text-espresso truncate">
              {displayName(staffMember)}
            </h1>
            <RoleBadge role={staffMember.role} label={staffMember.customRoleName} />
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Input
            type="month"
            value={month}
            onChange={(event) => setMonth(event.target.value)}
            className="w-40 border-mist"
            aria-label="Payslip and attendance month"
          />
          {canSetPassword && (
            <Button variant="outline" size="sm" onClick={() => setPasswordOpen(true)}>
              <KeyRound className="mr-1.5 h-3.5 w-3.5" />
              Set Password
            </Button>
          )}
          <StaffDocumentDownloadButton
            href={`/api/store/staff/${staffMember.id}/attendance/export?month=${encodeURIComponent(month)}`}
            label="Attendance CSV"
            filename={`attendance-${staffMember.id}-${month}.csv`}
          />
          <StaffDocumentDownloadButton
            href={`/api/store/staff/${staffMember.id}/payslip?month=${encodeURIComponent(month)}`}
            label="Payslip PDF"
            filename={`payslip-${staffMember.id}-${month}.pdf`}
          />
        </div>
      </div>

      {/* Tab Navigation */}
      <div className="flex gap-1 border-b border-sand/30">
        {tabs.map((t) => (
          <button
            key={t.key}
            type="button"
            onClick={() => setActiveTab(t.key)}
            className={`px-4 py-2 text-sm font-medium transition-colors border-b-2 -mb-px ${
              activeTab === t.key
                ? 'border-terracotta text-terracotta'
                : 'border-transparent text-sand-ink hover:text-espresso'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* Tab Content */}
      {activeTab === 'profile' && (
        <ProfileTab
          staffMember={staffMember}
          editOpen={editOpen}
          setEditOpen={setEditOpen}
          onSuccess={handleSuccess}
          canManage={hasPermission(PERMISSIONS.STAFF.manageStaff)}
          canForceLogout={sessionRole === 'OWNER' && sessionUserId !== staffMember.id}
          roles={editableRoles}
        />
      )}

      {activeTab === 'commission' && (
        <CommissionHistory staffId={staffId} />
      )}

      {activeTab === 'timeclock' && (
        <TimeClockHistoryPanel staffId={staffId} title="Time Clock" />
      )}

      <SetPasswordDialog
        staffId={staffMember.id}
        staffName={displayName(staffMember)}
        open={passwordOpen}
        onOpenChange={setPasswordOpen}
      />
    </div>
  );
}

// ── Set / Reset Password ─────────────────────────────────────────────────────

/**
 * ARGUS #339: the create form can leave an account with an unusable random
 * password (e.g. the follow-up call fails). This dialog is the guaranteed,
 * permission-gated path to give an existing staff member a usable password.
 */
function SetPasswordDialog({
  staffId,
  staffName,
  open,
  onOpenChange,
}: {
  staffId: string;
  staffName: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const queryClient = useQueryClient();
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setNewPassword('');
      setConfirmPassword('');
      setError(null);
    }
  }, [open]);

  const mutation = useMutation({
    mutationFn: async () => {
      const res = await fetch(`/api/store/staff/${staffId}/password`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ newPassword, confirmPassword }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => null);
        throw new Error(err?.error?.message ?? 'Failed to set the password');
      }
      return res.json();
    },
    onSuccess: () => {
      toast.success('Password updated. The staff member must sign in again.');
      queryClient.invalidateQueries({ queryKey: ['staff-detail', staffId] });
      queryClient.invalidateQueries({ queryKey: ['staff'] });
      onOpenChange(false);
    },
    onError: (err: Error) => {
      // The API message is safe to show; the password is never echoed.
      setError(err.message);
    },
  });

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    const validation = validateStaffPassword({ newPassword, confirmPassword });
    if (!validation.ok) {
      setError(validation.message);
      return;
    }
    setError(null);
    mutation.mutate();
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="font-display">Set password</DialogTitle>
          <DialogDescription>
            Set a new sign-in password for{' '}
            <span className="font-medium text-espresso">{staffName}</span>. Any active sessions
            for this account will be signed out. Use this when the account was created without a
            usable password.
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="staff-new-password">New password</Label>
            <Input
              id="staff-new-password"
              type="password"
              autoComplete="new-password"
              value={newPassword}
              onChange={(event) => setNewPassword(event.target.value)}
              minLength={8}
              required
            />
            <p className="text-xs text-sand-ink">At least 8 characters.</p>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="staff-confirm-password">Confirm password</Label>
            <Input
              id="staff-confirm-password"
              type="password"
              autoComplete="new-password"
              value={confirmPassword}
              onChange={(event) => setConfirmPassword(event.target.value)}
              required
            />
          </div>

          {error ? (
            <p role="alert" className="rounded border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
              {error}
            </p>
          ) : null}

          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
              disabled={mutation.isPending}
            >
              Cancel
            </Button>
            <Button type="submit" disabled={mutation.isPending}>
              {mutation.isPending ? 'Saving…' : 'Set password'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

// ── Profile Tab ──────────────────────────────────────────────────────────────

function ProfileTab({
  staffMember,
  editOpen,
  setEditOpen,
  onSuccess,
  canManage,
  canForceLogout,
  roles,
}: {
  staffMember: StaffDetail;
  editOpen: boolean;
  setEditOpen: (open: boolean) => void;
  onSuccess: () => void;
  canManage: boolean;
  canForceLogout: boolean;
  roles: AssignableRole[];
}) {
  const [forceLogoutOpen, setForceLogoutOpen] = useState(false);
  const [isForceLoggingOut, setIsForceLoggingOut] = useState(false);
  // ARGUS #459: show extras only, not the role defaults some legacy rows store.
  const explicitPermissions = extraPermissions(staffMember.permissions, staffMember.role);

  const handleForceLogout = useCallback(async () => {
    setIsForceLoggingOut(true);
    try {
      const res = await fetch(`/api/admin/users/${staffMember.id}/force-logout`, {
        method: 'POST',
      });
      const json = (await res.json().catch(() => null)) as
        | { message?: string; error?: string }
        | null;

      if (!res.ok) {
        toast.error(json?.error ?? 'Failed to force logout user');
        return;
      }

      toast.success(json?.message ?? 'User sessions have been invalidated.');
      setForceLogoutOpen(false);
    } catch {
      toast.error('Failed to force logout user');
    } finally {
      setIsForceLoggingOut(false);
    }
  }, [staffMember.id]);

  return (
    <div className="space-y-4">
      <div className="flex justify-end gap-2">
        {canForceLogout && (
          <Button
            variant="outline"
            size="sm"
            className="border-terracotta/40 text-terracotta hover:text-terracotta"
            onClick={() => setForceLogoutOpen(true)}
          >
            <LogOut className="mr-1.5 h-3.5 w-3.5" />
            Force Logout
          </Button>
        )}

        {canManage && (
          <Dialog open={editOpen} onOpenChange={setEditOpen}>
            <DialogTrigger asChild>
              <Button variant="outline" size="sm">
                <Pencil className="mr-1.5 h-3.5 w-3.5" />
                Edit Profile
              </Button>
            </DialogTrigger>
            <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
              <DialogHeader>
                <DialogTitle className="font-display">Edit Staff Member</DialogTitle>
              </DialogHeader>
              <EditStaffForm
                staffMember={staffMember}
                roles={roles}
                onSuccess={() => {
                  setEditOpen(false);
                  onSuccess();
                }}
              />
            </DialogContent>
          </Dialog>
        )}
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <Card>
          <CardHeader className="pb-1">
            <CardTitle className="text-xs font-body text-sand-ink uppercase tracking-wide">
              Email
            </CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-espresso font-medium">{staffMember.email}</p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-1">
            <CardTitle className="text-xs font-body text-sand-ink uppercase tracking-wide">
              Role
            </CardTitle>
          </CardHeader>
          <CardContent>
            <RoleBadge role={staffMember.role} label={staffMember.customRoleName} />
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-1">
            <CardTitle className="text-xs font-body text-sand-ink uppercase tracking-wide">
              Status
            </CardTitle>
          </CardHeader>
          <CardContent>
            <Badge variant={staffMember.isActive ? 'default' : 'secondary'}>
              {staffMember.isActive ? 'Active' : 'Inactive'}
            </Badge>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-1">
            <CardTitle className="text-xs font-body text-sand-ink uppercase tracking-wide">
              Commission Rate
            </CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-espresso font-mono">
              {staffMember.commissionRate !== null
                ? `${Number(staffMember.commissionRate).toFixed(2)}%`
                : '-'}
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-1">
            <CardTitle className="text-xs font-body text-sand-ink uppercase tracking-wide">
              Clocked In
            </CardTitle>
          </CardHeader>
          <CardContent>
            {staffMember.clockedInAt ? (
              <Badge variant="default" className="bg-green-100 text-green-800">
                Since {formatShortTime(staffMember.clockedInAt)}
              </Badge>
            ) : (
              <span className="text-sand-ink text-sm">Not clocked in</span>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-1">
            <CardTitle className="text-xs font-body text-sand-ink uppercase tracking-wide">
              Joined
            </CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-espresso text-sm">{formatDateTime(staffMember.createdAt)}</p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-1">
            <CardTitle className="text-xs font-body text-sand-ink uppercase tracking-wide">
              Last Login
            </CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-espresso text-sm">
              {staffMember.lastLoginAt ? formatDateTime(staffMember.lastLoginAt) : 'Never'}
            </p>
          </CardContent>
        </Card>

        <Card className="md:col-span-2">
          <CardHeader className="pb-1">
            <CardTitle className="text-xs font-body text-sand-ink uppercase tracking-wide">
              Explicit Permissions
            </CardTitle>
          </CardHeader>
          <CardContent>
            {explicitPermissions.length > 0 ? (
              <div className="flex flex-wrap gap-1.5">
                {explicitPermissions.map((permission) => (
                  <Badge
                    key={permission}
                    variant="secondary"
                    className="font-mono text-xs"
                  >
                    {permission}
                  </Badge>
                ))}
              </div>
            ) : (
              <p className="text-sand-ink text-sm">
                Role defaults only - no extra permissions assigned.
              </p>
            )}
          </CardContent>
        </Card>

        <Card className="md:col-span-2">
          <CardHeader className="pb-1">
            <CardTitle className="text-xs font-body text-sand-ink uppercase tracking-wide">
              HR &amp; Statutory Details
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              <DetailItem label="Full Name" value={staffMember.fullName ?? '-'} />
              <DetailItem label="NIC" value={staffMember.nic ?? '-'} />
              <DetailItem
                label="Contact Number"
                value={staffMember.contactNumber ?? '-'}
              />
              <DetailItem
                label="Address"
                value={staffMember.address ?? '-'}
                className="sm:col-span-2 lg:col-span-3"
              />
              <DetailItem
                label="Basic Salary"
                value={
                  staffMember.basicSalary !== null
                    ? formatRupee(staffMember.basicSalary)
                    : '-'
                }
              />
              <DetailItem
                label="Allowances"
                value={
                  staffMember.allowances !== null
                    ? formatRupee(staffMember.allowances)
                    : '-'
                }
              />
              <DetailItem
                label="Bank"
                value={
                  staffMember.bankName || staffMember.bankBranch
                    ? [staffMember.bankName, staffMember.bankBranch]
                        .filter(Boolean)
                        .join(' · ')
                    : '-'
                }
              />
              <DetailItem
                label="Account Number"
                value={maskBankAccountNumber(staffMember.bankAccountNumber) ?? '-'}
              />
              <DetailItem label="ETF Number" value={staffMember.etfNumber ?? '-'} />
              <DetailItem label="EPF Number" value={staffMember.epfNumber ?? '-'} />
            </div>
          </CardContent>
        </Card>
      </div>

      <Dialog open={forceLogoutOpen} onOpenChange={setForceLogoutOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle className="font-display">Force Logout User</DialogTitle>
            <DialogDescription>
              This will immediately invalidate all active sessions for {displayName(staffMember)}.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => setForceLogoutOpen(false)}
              disabled={isForceLoggingOut}
            >
              Cancel
            </Button>
            <Button
              variant="destructive"
              onClick={() => {
                void handleForceLogout();
              }}
              disabled={isForceLoggingOut}
            >
              {isForceLoggingOut ? 'Invalidating…' : 'Force Logout'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

// ── Edit Staff Form ──────────────────────────────────────────────────────────

function EditStaffForm({
  staffMember,
  roles,
  onSuccess,
}: {
  staffMember: StaffDetail;
  roles: AssignableRole[];
  onSuccess: () => void;
}) {
  const form = useForm<UpdateStaffInput>({
    resolver: standardSchemaResolver(UpdateStaffSchema),
    defaultValues: {
      email: staffMember.email,
      role: staffMember.role as AssignableRole,
      ...(staffMember.customRoleId ? { customRoleId: staffMember.customRoleId } : {}),
      isActive: staffMember.isActive,
      commissionRate: staffMember.commissionRate ?? undefined,
      fullName: staffMember.fullName ?? undefined,
      nic: staffMember.nic ?? undefined,
      contactNumber: staffMember.contactNumber ?? undefined,
      address: staffMember.address ?? undefined,
      basicSalary: staffMember.basicSalary ?? undefined,
      allowances: staffMember.allowances ?? undefined,
      bankName: staffMember.bankName ?? undefined,
      bankBranch: staffMember.bankBranch ?? undefined,
      bankAccountNumber: staffMember.bankAccountNumber ?? undefined,
      etfNumber: staffMember.etfNumber ?? undefined,
      epfNumber: staffMember.epfNumber ?? undefined,
    },
  });

  const mutation = useMutation({
    mutationFn: async (data: UpdateStaffInput) => {
      const res = await fetch(`/api/store/staff/${staffMember.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...data,
          ...(staffMember.customRoleId ? { customRoleId: staffMember.customRoleId } : {}),
        }),
      });
      if (!res.ok) {
        const err = await res.json();
        throw new Error(err?.error?.message ?? 'Failed to update staff member');
      }
      return res.json();
    },
    onSuccess: () => {
      toast.success('Staff member updated');
      onSuccess();
    },
    onError: (err) => {
      toast.error(err.message);
    },
  });

  return (
    <form onSubmit={form.handleSubmit((data) => mutation.mutate(data))} className="space-y-5">
      <div className="space-y-3">
        <p className="text-xs font-semibold uppercase tracking-[0.18em] text-sand-ink">
          Personal &amp; access
        </p>
        <div className="space-y-2">
          <Label htmlFor="edit-fullName">Full Name</Label>
          <Input id="edit-fullName" placeholder="e.g. Nimal Perera" {...form.register('fullName')} />
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-2">
            <Label htmlFor="edit-email">Email</Label>
            <Input id="edit-email" type="email" {...form.register('email')} />
            {form.formState.errors.email && (
              <p className="text-sm text-terracotta">{form.formState.errors.email.message}</p>
            )}
          </div>
          <div className="space-y-2">
            <Label htmlFor="edit-role">Role</Label>
            <Select
              value={form.watch('role') ?? ''}
              onValueChange={(val) => form.setValue('role', val as AssignableRole)}
            >
              <SelectTrigger id="edit-role">
                <SelectValue placeholder="Select role" />
              </SelectTrigger>
              <SelectContent>
                {roles.map((r) => (
                  <SelectItem key={r} value={r}>
                    {r.replace('_', ' ')}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-2">
            <Label htmlFor="edit-nic">NIC</Label>
            <Input id="edit-nic" placeholder="e.g. 912345678V / 199912345678" {...form.register('nic')} />
            {form.formState.errors.nic && (
              <p className="text-sm text-terracotta">{form.formState.errors.nic.message}</p>
            )}
          </div>
          <div className="space-y-2">
            <Label htmlFor="edit-contactNumber">Contact Number</Label>
            <Input
              id="edit-contactNumber"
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
          <Label htmlFor="edit-address">Address</Label>
          <Textarea id="edit-address" rows={2} {...form.register('address')} />
        </div>

        <div className="space-y-2">
          <Label htmlFor="edit-commission">Commission Rate (%)</Label>
          <Input
            id="edit-commission"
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
        </div>
      </div>

      <div className="space-y-3 border-t border-mist pt-4">
        <p className="text-xs font-semibold uppercase tracking-[0.18em] text-sand-ink">
          Salary &amp; allowances
        </p>
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-2">
            <Label htmlFor="edit-basicSalary">Basic Salary (LKR)</Label>
            <Input
              id="edit-basicSalary"
              type="number"
              step="0.01"
              min="0"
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
            <Label htmlFor="edit-allowances">Allowances (LKR)</Label>
            <Input
              id="edit-allowances"
              type="number"
              step="0.01"
              min="0"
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

      <div className="space-y-3 border-t border-mist pt-4">
        <p className="text-xs font-semibold uppercase tracking-[0.18em] text-sand-ink">
          Banking &amp; statutory
        </p>
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-2">
            <Label htmlFor="edit-bankName">Bank Name</Label>
            <Input id="edit-bankName" {...form.register('bankName')} />
          </div>
          <div className="space-y-2">
            <Label htmlFor="edit-bankBranch">Branch</Label>
            <Input id="edit-bankBranch" {...form.register('bankBranch')} />
          </div>
          <div className="space-y-2">
            <Label htmlFor="edit-bankAccountNumber">Account Number</Label>
            <Input id="edit-bankAccountNumber" {...form.register('bankAccountNumber')} />
          </div>
          <div className="space-y-2">
            <Label htmlFor="edit-etfNumber">ETF Number</Label>
            <Input id="edit-etfNumber" {...form.register('etfNumber')} />
          </div>
          <div className="space-y-2">
            <Label htmlFor="edit-epfNumber">EPF Number</Label>
            <Input id="edit-epfNumber" {...form.register('epfNumber')} />
          </div>
        </div>
      </div>

      <Button type="submit" className="w-full" disabled={mutation.isPending}>
        {mutation.isPending ? 'Saving...' : 'Save Changes'}
      </Button>
    </form>
  );
}

// ── Commission History ───────────────────────────────────────────────────────

interface CommissionRecord {
  id: string;
  saleId: string;
  baseAmount: string;
  commissionRate: string;
  earnedAmount: string;
  /** Money actually allocated to this record by a recorded payout. */
  paidAmount: string;
  isPaid: boolean;
  createdAt: string;
  sale: { id: string; totalAmount: string; createdAt: string };
  payout: { id: string; paidAt: string } | null;
}

interface CommissionSummary {
  totalEarned: string;
  totalPaid: string;
  unpaid: string;
  lastPayout: { id: string; paidAt: string; totalEarned: string } | null;
}

interface CommissionData {
  records: CommissionRecord[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
  /** Full-ledger totals — independent of the current page (ARGUS #337). */
  summary: CommissionSummary;
}

function CommissionHistory({ staffId }: { staffId: string }) {
  const [page, setPage] = useState(1);
  const pageSize = 10;

  const { data, isLoading } = useQuery<{ success: boolean; data: CommissionData }>({
    queryKey: ['staff-commissions', staffId, page],
    queryFn: async () => {
      const params = new URLSearchParams({
        page: String(page),
        pageSize: String(pageSize),
      });
      const res = await fetch(`/api/store/staff/${staffId}/commissions?${params}`);
      if (!res.ok) throw new Error('Failed to fetch commissions');
      return res.json();
    },
  });

  const commissions = data?.data;

  // ARGUS #337: totals come from the server's full-ledger aggregates, not from
  // the ten rows on this page, and only recorded payout money counts as paid.
  const totalEarned = Number(commissions?.summary?.totalEarned ?? 0);
  const totalPaid = Number(commissions?.summary?.totalPaid ?? 0);
  const unpaid = Number(commissions?.summary?.unpaid ?? 0);
  const lastPayout = commissions?.summary?.lastPayout ?? null;

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader>
          <CardTitle className="text-lg font-display text-espresso">Commission History</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          {/* Summary badges */}
          <div className="flex flex-wrap gap-3">
            <Badge variant="secondary" className="gap-1 text-xs">
              Total Earned: {formatRupee(totalEarned)}
            </Badge>
            <Badge variant="secondary" className="gap-1 text-xs bg-green-100 text-green-800">
              Total Paid: {formatRupee(totalPaid)}
            </Badge>
            <Badge variant="secondary" className="gap-1 text-xs bg-amber-100 text-amber-800">
              Unpaid: {formatRupee(unpaid)}
            </Badge>
          </div>
          {lastPayout ? (
            <p className="text-xs text-sand-ink">
              Last payout {lastPayout.id} on {formatShortDate(lastPayout.paidAt)} (
              {formatRupee(lastPayout.totalEarned)}).
            </p>
          ) : null}

          {isLoading ? (
            <div className="space-y-2">
              {Array.from({ length: 5 }).map((_, i) => (
                <Skeleton key={i} className="h-10 w-full" />
              ))}
            </div>
          ) : !commissions?.records.length ? (
            <p className="text-sand-ink text-sm py-4 text-center">No commission records found.</p>
          ) : (
            <>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Sale ID</TableHead>
                    <TableHead>Date</TableHead>
                    <TableHead className="text-right">Base Amount</TableHead>
                    <TableHead className="text-right">Rate</TableHead>
                    <TableHead className="text-right">Earned</TableHead>
                    <TableHead className="text-right">Paid</TableHead>
                    <TableHead>Type</TableHead>
                    <TableHead>Status</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {commissions.records.map((r) => {
                    const status = getCommissionRecordStatus(r);
                    return (
                    <TableRow key={r.id}>
                      <TableCell className="font-mono text-xs break-all">
                        {r.saleId}
                      </TableCell>
                      <TableCell className="text-sm">
                        {formatShortDateTime(r.createdAt)}
                      </TableCell>
                      <TableCell className="text-right font-mono text-sm">
                        {formatRupee(r.baseAmount)}
                      </TableCell>
                      <TableCell className="text-right font-mono text-sm">
                        {Number(r.commissionRate).toFixed(2)}%
                      </TableCell>
                      <TableCell className="text-right font-mono text-sm">
                        {formatRupee(r.earnedAmount)}
                      </TableCell>
                      <TableCell className="text-right font-mono text-sm">
                        {formatRupee(r.paidAmount)}
                      </TableCell>
                      <TableCell>
                        <Badge
                          variant="secondary"
                          className={
                            Number(r.earnedAmount) >= 0
                              ? 'bg-green-100 text-green-800'
                              : 'bg-red-100 text-red-800'
                          }
                        >
                          {Number(r.earnedAmount) >= 0 ? 'Credit' : 'Debit'}
                        </Badge>
                      </TableCell>
                      <TableCell>
                        <Badge
                          variant="secondary"
                          className={
                            status === 'PAID'
                              ? 'bg-green-100 text-green-800'
                              : status === 'PARTIAL'
                                ? 'bg-blue-100 text-blue-800'
                                : 'bg-amber-100 text-amber-800'
                          }
                        >
                          {status === 'PAID' ? 'Paid' : status === 'PARTIAL' ? 'Partial' : 'Unpaid'}
                        </Badge>
                        {r.payout ? (
                          <p className="mt-0.5 font-mono text-[10px] text-sand-ink break-all">
                            {r.payout.id} · {formatShortDate(r.payout.paidAt)}
                          </p>
                        ) : null}
                      </TableCell>
                    </TableRow>
                    );
                  })}
                </TableBody>
              </Table>

              {/* Pagination */}
              {commissions.totalPages > 1 && (
                <div className="flex justify-center gap-2 pt-2">
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={page <= 1}
                    onClick={() => setPage((p) => p - 1)}
                  >
                    Previous
                  </Button>
                  <span className="text-sm text-sand-ink self-center">
                    Page {page} of {commissions.totalPages}
                  </span>
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={page >= commissions.totalPages}
                    onClick={() => setPage((p) => p + 1)}
                  >
                    Next
                  </Button>
                </div>
              )}
            </>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

// ── Time Clock History ───────────────────────────────────────────────────────

