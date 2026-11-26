'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Download } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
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
import { toast } from 'sonner';
import { usePermissions } from '@/hooks/usePermissions';
import { PERMISSIONS } from '@/lib/constants/permissions';
import { COMMISSION_PAYOUT_REQUIRES_OWNER } from '@/lib/services/commission-payout-permission.core';
import { formatRupee } from '@/lib/format';
import { formatLocalDateYmd } from '@/lib/utils/commission-period';
import {
  commissionPayoutAmount,
  formatCommissionDate,
  formatCommissionDateTime,
  formatCommissionWindow,
} from '@/lib/services/commissionPayoutPresentation.core';
import { staffDisplayName } from '@/lib/utils/staff-name';
import {
  fetchCommissionEnvelope,
  resolveCommissionReportState,
} from '@/lib/services/commission-report-state';

interface CommissionSummary {
  userId: string;
  email: string;
  fullName: string | null;
  role: string;
  /** False when the staff member has been deactivated (ARGUS #1234). */
  isActive?: boolean;
  totalEarned: string;
  totalPaid: string;
  unpaid: string;
}

interface PaymentAccountOption {
  id: string;
  name: string;
  type: string;
  balance: string;
}

interface CommissionPayoutHistoryRecord {
  id: string;
  userId: string;
  userEmail: string;
  userName: string | null;
  userRole: string;
  /** Amount actually paid by this payout (partial payouts pay less than earned). */
  amountPaid?: string;
  totalEarned: string;
  periodStart: string;
  periodEnd: string;
  paidAt: string;
  authorizedByEmail: string;
  authorizedByName: string | null;
  note: string | null;
  paymentMethod: string | null;
  paymentAccountId: string | null;
  paymentAccountName: string | null;
  proofReference: string | null;
  allocation: {
    recordCount: number;
    grossAllocated: string;
    adjustmentsSettled: string;
    netAllocated: string;
  } | null;
}

const ROLE_COLORS: Record<string, string> = {
  OWNER: 'bg-espresso text-pearl',
  MANAGER: 'bg-terracotta text-pearl',
  CASHIER: 'bg-sand text-espresso',
  STOCK_CLERK: 'bg-mist text-espresso',
  FACTORY_MANAGER: 'bg-mist text-espresso',
};

function getDefaultPeriod() {
  const now = new Date();
  const start = new Date(now.getFullYear(), now.getMonth(), 1);
  const end = new Date(now.getFullYear(), now.getMonth() + 1, 0);
  return {
    start: formatLocalDateYmd(start),
    end: formatLocalDateYmd(end),
  };
}

export default function CommissionReportsClient() {
  const queryClient = useQueryClient();
  const { hasPermission } = usePermissions();
  const canPay = hasPermission(PERMISSIONS.PAYROLL.payCommission);
  const defaults = getDefaultPeriod();
  const [periodStart, setPeriodStart] = useState(defaults.start);
  const [periodEnd, setPeriodEnd] = useState(defaults.end);
  const [payoutPage, setPayoutPage] = useState(1);
  const payoutPageSize = 20;
  const [payoutTarget, setPayoutTarget] = useState<CommissionSummary | undefined>(undefined);
  const [payoutOpen, setPayoutOpen] = useState(false);
  const [payoutNotes, setPayoutNotes] = useState('');
  const [paymentAccountId, setPaymentAccountId] = useState('');
  const [payoutAmount, setPayoutAmount] = useState('');
  const [proofReference, setProofReference] = useState('');
  const [selectedHistory, setSelectedHistory] = useState<CommissionPayoutHistoryRecord | null>(null);

  // ARGUS #1238: an inverted window is invalid input, not an empty period.
  // Validate before querying so the page shows one clear error instead of a
  // 400 summary plus a valid-looking empty payout history.
  const periodInvalid =
    Boolean(periodStart) && Boolean(periodEnd) && periodEnd < periodStart;
  const periodError = periodInvalid
    ? `The period end (${formatCommissionDate(periodEnd)}) cannot be before the period start (${formatCommissionDate(periodStart)}).`
    : null;

  const {
    data: summaryData,
    isLoading,
    isError: summaryError,
    error: summaryErrorObject,
    refetch: refetchSummary,
  } = useQuery<CommissionSummary[]>({
    queryKey: ['commission-summary', periodStart, periodEnd],
    enabled: !periodInvalid,
    queryFn: () => {
      const params = new URLSearchParams({
        periodStart: new Date(periodStart).toISOString(),
        periodEnd: new Date(periodEnd + 'T23:59:59.999Z').toISOString(),
      });
      return fetchCommissionEnvelope<CommissionSummary[]>(
        `/api/store/staff/commissions?${params}`,
      );
    },
  });

  const {
    data: payoutHistoryData,
    isLoading: payoutHistoryLoading,
    isError: payoutHistoryError,
    error: payoutHistoryErrorObject,
    refetch: refetchPayoutHistory,
  } = useQuery<{
    records: CommissionPayoutHistoryRecord[];
    page?: number;
    totalPages?: number;
    total?: number;
  }>({
    queryKey: ['commission-payout-history', periodStart, periodEnd, payoutPage],
    enabled: !periodInvalid,
    queryFn: () => {
      const params = new URLSearchParams({
        periodStart: new Date(periodStart).toISOString(),
        periodEnd: new Date(periodEnd + 'T23:59:59.999Z').toISOString(),
        page: String(payoutPage),
        pageSize: String(payoutPageSize),
      });
      return fetchCommissionEnvelope<{
        records: CommissionPayoutHistoryRecord[];
        page: number;
        totalPages: number;
        total: number;
      }>(`/api/store/staff/commissions/payouts?${params}`);
    },
  });

  useEffect(() => {
    setPayoutPage(1);
  }, [periodStart, periodEnd]);

  // ARGUS #1235: a failed account load must not look like "no accounts" — the
  // owner could not tell it apart from not having selected one.
  const {
    data: accountsData,
    isError: accountsError,
    error: accountsErrorObject,
    isLoading: accountsLoading,
    refetch: refetchAccounts,
  } = useQuery<{ accounts: PaymentAccountOption[] }>({
    queryKey: ['payment-accounts', 'active'],
    queryFn: () =>
      fetchCommissionEnvelope<{ accounts: PaymentAccountOption[] }>(
        '/api/store/payment-accounts?status=ACTIVE',
      ),
  });
  const paymentAccounts = accountsData?.accounts ?? [];

  const payoutMutation = useMutation({
    mutationFn: async (target: CommissionSummary) => {
      const res = await fetch('/api/store/staff/commissions/payout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userId: target.userId,
          periodStart: new Date(periodStart).toISOString(),
          periodEnd: new Date(periodEnd + 'T23:59:59.999Z').toISOString(),
          notes: payoutNotes.trim() || undefined,
          paymentAccountId,
          amount: Number(payoutAmount),
          proofReference: proofReference.trim() || undefined,
        }),
      });
      if (!res.ok) {
        const err = await res.json();
        throw new Error(err?.error?.message ?? 'Failed to create payout');
      }
      return res.json();
    },
    onSuccess: () => {
      toast.success('Payout recorded successfully');
      setPayoutOpen(false);
      setPayoutTarget(undefined);
      setPayoutNotes('');
      setProofReference('');
      setPaymentAccountId('');
      setPayoutAmount('');
      queryClient.invalidateQueries({ queryKey: ['commission-summary'] });
      queryClient.invalidateQueries({ queryKey: ['commission-payout-history'] });
      queryClient.invalidateQueries({ queryKey: ['payment-accounts'] });
      queryClient.invalidateQueries({ queryKey: ['expenses'] });
      queryClient.invalidateQueries({ queryKey: ['cash-flow'] });
    },
    onError: (err) => {
      toast.error(err.message);
    },
  });

  const summaries = summaryData ?? [];
  const payoutHistory = payoutHistoryData?.records ?? [];
  const summaryState = resolveCommissionReportState({
    isLoading,
    isError: summaryError,
    hasData: summaries.length > 0,
  });
  const payoutHistoryState = resolveCommissionReportState({
    isLoading: payoutHistoryLoading,
    isError: payoutHistoryError,
    hasData: payoutHistory.length > 0,
  });
  const totalUnpaid = useMemo(
    () => summaries.reduce((sum, summary) => sum + Number(summary.unpaid), 0),
    [summaries],
  );

  const payoutUnpaid = payoutTarget ? Number(payoutTarget.unpaid) : 0;
  const payoutAmountNumber = Number(payoutAmount) || 0;
  const selectedAccount = paymentAccounts.find((account) => account.id === paymentAccountId);
  const payoutRemaining = Math.max(0, payoutUnpaid - payoutAmountNumber);
  const payoutIsFull =
    payoutUnpaid > 0 && Math.abs(payoutAmountNumber - payoutUnpaid) < 0.005;
  // ARGUS #1236: an over-balance amount is invalid, not a partial payout.
  const payoutExceedsBalance =
    payoutUnpaid > 0 && payoutAmountNumber > payoutUnpaid + 0.005;
  const insufficientFunds = selectedAccount
    ? payoutAmountNumber > Number(selectedAccount.balance) + 0.005
    : false;
  const payoutValid =
    Boolean(paymentAccountId) &&
    payoutAmountNumber > 0 &&
    payoutAmountNumber <= payoutUnpaid + 0.005 &&
    !insufficientFunds &&
    !periodInvalid;

  const downloadCSV = useCallback(() => {
    if (summaries.length === 0) {
      toast.info('No commission data to export for this period.');
      return;
    }
    const rows: string[][] = [
      ['Staff', 'Role', 'Total Earned (LKR)', 'Total Paid (LKR)', 'Unpaid Balance (LKR)', 'Period Start', 'Period End'],
      ...summaries.map((s) => [
        s.fullName ?? staffDisplayName(s.email),
        s.role,
        Number(s.totalEarned).toFixed(2),
        Number(s.totalPaid).toFixed(2),
        Number(s.unpaid).toFixed(2),
        formatCommissionDate(periodStart),
        formatCommissionDate(periodEnd),
      ]),
    ];
    const csv = rows
      .map((row) => row.map((cell) => `"${String(cell).replace(/"/g, '""')}"`).join(','))
      .join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `commissions_${periodStart}_to_${periodEnd}.csv`;
    link.click();
    URL.revokeObjectURL(url);
    toast.success('Commission report downloaded.');
  }, [summaries, periodStart, periodEnd]);

  return (
    <div className="space-y-6 p-6 md:p-8">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-2xl font-display font-bold text-espresso">Commission Reports</h1>
          <p className="mt-1 text-sm text-sand-ink">Track unpaid balances, record proof of payout, and revisit payout receipts without leaving the commissions workflow.</p>
        </div>
        <div className="flex items-center gap-3">
          <div className="rounded-lg border border-mist bg-pearl/40 px-4 py-3 text-right">
            <p className="text-xs uppercase tracking-[0.2em] text-sand-ink">Open liability</p>
            <p className="font-display text-2xl text-espresso">
              {periodInvalid
                ? 'Unavailable'
                : summaryState === 'error'
                  ? 'Unavailable'
                  : summaryState === 'loading'
                    ? '-'
                    : formatRupee(totalUnpaid.toFixed(2))}
            </p>
          </div>
          <Button
            variant="outline"
            size="sm"
            onClick={downloadCSV}
            disabled={summaryState !== 'ready'}
            className="gap-1.5"
          >
            <Download className="h-4 w-4" />
            Export CSV
          </Button>
        </div>
      </div>

      {/* Period Selector */}
      <Card>
        <CardContent className="pt-4">
          <div className="flex flex-wrap items-end gap-4">
            <div className="space-y-1">
              <Label htmlFor="period-start" className="text-xs text-sand-ink">
                Period Start
              </Label>
              <Input
                id="period-start"
                type="date"
                value={periodStart}
                onChange={(e) => setPeriodStart(e.target.value)}
                className="w-44"
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="period-end" className="text-xs text-sand-ink">
                Period End
              </Label>
              <Input
                id="period-end"
                type="date"
                value={periodEnd}
                onChange={(e) => setPeriodEnd(e.target.value)}
                className="w-44"
              />
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Summary Table */}
      {periodInvalid ? (
        <Card>
          <CardContent className="py-8 text-center text-sm" role="alert">
            <p className="text-[#9B2226]">{periodError}</p>
          </CardContent>
        </Card>
      ) : summaryState === 'loading' ? (
        <div className="space-y-3">
          {Array.from({ length: 4 }).map((_, i) => (
            <Skeleton key={i} className="h-12 w-full" />
          ))}
        </div>
      ) : summaryState === 'error' ? (
        <Card>
          <CardContent className="py-8 text-center text-sm">
            <p className="text-sand-ink">
              Could not load commission summary:{' '}
              {summaryErrorObject instanceof Error
                ? summaryErrorObject.message
                : 'the request failed'}
            </p>
            <Button variant="outline" className="mt-4" onClick={() => void refetchSummary()}>
              Retry
            </Button>
          </CardContent>
        </Card>
      ) : summaryState === 'empty' ? (
        <Card>
          <CardContent className="py-8 text-center text-sand-ink text-sm">
            No commission data for this period.
          </CardContent>
        </Card>
      ) : (
        <Card>
          <CardHeader>
            <CardTitle className="text-lg font-display text-espresso">Staff Commissions</CardTitle>
          </CardHeader>
          <CardContent>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Staff</TableHead>
                  <TableHead>Role</TableHead>
                  <TableHead className="text-right">Total Earned</TableHead>
                  <TableHead className="text-right">Total Paid</TableHead>
                  <TableHead className="text-right">Unpaid</TableHead>
                  <TableHead className="text-right">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {summaries.map((s) => (
                  <TableRow key={s.userId}>
                    <TableCell className="text-espresso">
                      <span className="inline-flex items-center gap-2">
                        {s.fullName ?? staffDisplayName(s.email)}
                        {s.isActive === false ? (
                          <Badge variant="secondary" className="text-xs">
                            Deactivated
                          </Badge>
                        ) : null}
                      </span>
                    </TableCell>
                    <TableCell>
                      <Badge className={`${ROLE_COLORS[s.role] ?? 'bg-mist text-espresso'} hover:opacity-90`}>
                        {s.role.replace('_', ' ')}
                      </Badge>
                    </TableCell>
                    <TableCell className="text-right font-mono">{formatRupee(s.totalEarned)}</TableCell>
                    <TableCell className="text-right font-mono">{formatRupee(s.totalPaid)}</TableCell>
                    <TableCell className="text-right font-mono">
                      {Number(s.unpaid) > 0 ? (
                        <span className="text-terracotta font-semibold">{formatRupee(s.unpaid)}</span>
                      ) : (
                        formatRupee(s.unpaid)
                      )}
                    </TableCell>
                    <TableCell className="text-right">
                      {Number(s.unpaid) > 0 && canPay && (
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => {
                            setPayoutTarget(s);
                            setPayoutAmount(Number(s.unpaid).toFixed(2));
                            setPaymentAccountId(paymentAccounts[0]?.id ?? '');
                            setPayoutOpen(true);
                          }}
                        >
                          Mark as Paid
                        </Button>
                      )}
                      {Number(s.unpaid) > 0 && !canPay && (
                        <span className="text-xs text-sand-ink">
                          Owner approval required
                        </span>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}

      {!periodInvalid && (
      <Card>
        <CardHeader>
          <CardTitle className="text-lg font-display text-espresso">Payout History for the Selected Commission Period</CardTitle>
        </CardHeader>
        <CardContent>
          {payoutHistoryState === 'loading' ? (
            <div className="space-y-3">
              {Array.from({ length: 4 }).map((_, i) => (
                <Skeleton key={i} className="h-12 w-full" />
              ))}
            </div>
          ) : payoutHistoryState === 'error' ? (
            <div className="rounded-lg border border-dashed border-mist bg-pearl/50 px-4 py-8 text-center text-sm">
              <p className="text-sand-ink">
                Could not load payout history:{' '}
                {payoutHistoryErrorObject instanceof Error
                  ? payoutHistoryErrorObject.message
                  : 'the request failed'}
              </p>
              <Button
                variant="outline"
                className="mt-4"
                onClick={() => void refetchPayoutHistory()}
              >
                Retry
              </Button>
            </div>
          ) : payoutHistoryState === 'empty' ? (
            <div className="rounded-lg border border-dashed border-mist bg-pearl/50 px-4 py-8 text-center text-sm text-sand-ink">
              No payouts recorded for commission period{' '}
              {formatCommissionWindow(periodStart, periodEnd)}.
            </div>
          ) : (
            <>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Staff</TableHead>
                  <TableHead>Commission Window</TableHead>
                  <TableHead>Paid At</TableHead>
                  <TableHead>Method</TableHead>
                  <TableHead className="text-right">Amount</TableHead>
                  <TableHead>Proof</TableHead>
                  <TableHead className="text-right">Receipt</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {payoutHistory.map((payout) => (
                  <TableRow key={payout.id}>
                    <TableCell>
                      <div>
                        <p className="font-medium text-espresso">
                          {payout.userName ?? staffDisplayName(payout.userEmail)}
                        </p>
                        <p className="text-xs text-sand-ink">
                          Approved by{' '}
                          {payout.authorizedByName ?? staffDisplayName(payout.authorizedByEmail)}
                        </p>
                      </div>
                    </TableCell>
                    <TableCell className="text-xs text-sand-ink">
                      {formatCommissionWindow(payout.periodStart, payout.periodEnd)}
                    </TableCell>
                    <TableCell className="text-sm text-sand-ink">
                      {formatCommissionDateTime(payout.paidAt)}
                    </TableCell>
                    <TableCell className="text-sm text-espresso">
                      {payout.paymentAccountName ?? payout.paymentMethod ?? 'Manual'}
                    </TableCell>
                    <TableCell className="text-right font-mono">
                      {formatRupee(commissionPayoutAmount(payout))}
                    </TableCell>
                    <TableCell className="text-sm text-sand-ink">{payout.proofReference ?? '-'}</TableCell>
                    <TableCell className="text-right">
                      <Button variant="outline" size="sm" onClick={() => setSelectedHistory(payout)}>
                        View Receipt
                      </Button>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            {(payoutHistoryData?.totalPages ?? 1) > 1 && (
              <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs text-sand-ink">
                  Page {payoutHistoryData?.page ?? payoutPage} of{' '}
                  {payoutHistoryData?.totalPages ?? 1}
                  {typeof payoutHistoryData?.total === 'number'
                    ? ` · ${payoutHistoryData.total} payouts`
                    : ''}
                </p>
                <div className="flex gap-2">
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={payoutPage <= 1 || payoutHistoryLoading}
                    onClick={() => setPayoutPage((page) => Math.max(1, page - 1))}
                  >
                    Previous
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={
                      payoutHistoryLoading ||
                      payoutPage >= (payoutHistoryData?.totalPages ?? 1)
                    }
                    onClick={() => setPayoutPage((page) => page + 1)}
                  >
                    Next
                  </Button>
                </div>
              </div>
            )}
            </>
          )}
        </CardContent>
      </Card>
      )}

      {/* Payout Confirmation Dialog */}
      <Dialog open={payoutOpen} onOpenChange={setPayoutOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle className="font-display">Confirm Commission Payout</DialogTitle>
          </DialogHeader>
          {payoutTarget && (
            <div className="space-y-4">
              <p className="text-sm text-espresso">
                Pay commission to{' '}
                <span className="font-semibold">
                  {payoutTarget.fullName ?? staffDisplayName(payoutTarget.email)}
                </span>{' '}
                for the period {formatCommissionWindow(periodStart, periodEnd)}. Unpaid balance:{' '}
                <span className="font-semibold">{formatRupee(payoutTarget.unpaid)}</span>.
              </p>

              <div className="grid gap-4 md:grid-cols-2">
                <div className="space-y-2">
                  <Label htmlFor="payout-amount">Payout Amount (LKR)</Label>
                  <Input
                    id="payout-amount"
                    type="number"
                    min="0.01"
                    max={payoutUnpaid.toFixed(2)}
                    step="0.01"
                    value={payoutAmount}
                    onChange={(event) => setPayoutAmount(event.target.value)}
                    className="font-mono"
                  />
                  <p className="text-xs text-sand-ink">
                    {payoutExceedsBalance
                      ? null
                      : payoutIsFull
                        ? 'Pays the full balance.'
                        : `Leaves ${formatRupee(payoutRemaining.toFixed(2))} unpaid for a later payout.`}
                  </p>
                  {payoutExceedsBalance && (
                    <p className="text-xs text-[#9B2226]">
                      Amount cannot exceed the unpaid balance of{' '}
                      {formatRupee(payoutUnpaid.toFixed(2))}.
                    </p>
                  )}
                </div>
                <div className="space-y-2">
                  <Label htmlFor="payment-account">Payment Account</Label>
                  <Select value={paymentAccountId} onValueChange={setPaymentAccountId}>
                    <SelectTrigger id="payment-account" disabled={accountsError || accountsLoading}>
                      <SelectValue placeholder="Select the account to pay from" />
                    </SelectTrigger>
                    <SelectContent>
                      {paymentAccounts.length === 0 ? (
                        <SelectItem value="__none" disabled>
                          {accountsLoading
                            ? 'Loading accounts…'
                            : accountsError
                              ? 'Payment accounts could not be loaded'
                              : 'No active payment accounts'}
                        </SelectItem>
                      ) : (
                        paymentAccounts.map((account) => (
                          <SelectItem key={account.id} value={account.id}>
                            {account.name} - {formatRupee(account.balance)}
                          </SelectItem>
                        ))
                      )}
                    </SelectContent>
                  </Select>
                  {accountsError ? (
                    <div className="flex items-center gap-2 text-xs text-[#9B2226]">
                      <span>
                        Payment accounts could not be loaded
                        {accountsErrorObject instanceof Error
                          ? `: ${accountsErrorObject.message}`
                          : '.'}
                      </span>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="h-6 px-2 text-xs"
                        onClick={() => {
                          void refetchAccounts();
                        }}
                      >
                        Retry
                      </Button>
                    </div>
                  ) : null}
                  <p className="text-xs text-sand-ink">
                    {selectedAccount
                      ? `Available: ${formatRupee(selectedAccount.balance)}. The payout is deducted from this account.`
                      : 'The payout is deducted from the selected account and logged as a Staff Commissions expense.'}
                  </p>
                  {insufficientFunds && (
                    <p className="text-xs text-[#9B2226]">
                      The selected account does not have enough balance for this payout.
                    </p>
                  )}
                </div>
              </div>

              <div className="grid gap-4 md:grid-cols-2">
                <div className="space-y-2">
                  <Label htmlFor="proof-reference">Proof / Receipt Ref</Label>
                  <Input id="proof-reference" value={proofReference} onChange={(e) => setProofReference(e.target.value)} placeholder="TRX-2026-0001" />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="payout-notes">Internal Notes</Label>
                  <Input id="payout-notes" value={payoutNotes} onChange={(e) => setPayoutNotes(e.target.value)} placeholder="Transferred via BOC online banking" />
                </div>
              </div>

              {!payoutIsFull && !payoutExceedsBalance && payoutAmountNumber > 0 && (
                <div className="rounded-lg border border-[#B7791F]/30 bg-[#FDF6E7] p-3 text-xs text-espresso">
                  Partial payout: {formatRupee(payoutAmountNumber.toFixed(2))} now,{' '}
                  {formatRupee(payoutRemaining.toFixed(2))} stays outstanding.
                </div>
              )}

              {!canPay && (
                <p className="text-xs text-[#9B2226]">
                  {COMMISSION_PAYOUT_REQUIRES_OWNER}
                </p>
              )}

              <div className="flex justify-end gap-2">
                <Button variant="outline" onClick={() => setPayoutOpen(false)}>
                  Cancel
                </Button>
                <Button
                  onClick={() => payoutMutation.mutate(payoutTarget)}
                  disabled={
                    payoutMutation.isPending ||
                    !payoutValid ||
                    !canPay ||
                    accountsError ||
                    accountsLoading
                  }
                >
                  {payoutMutation.isPending ? 'Processing...' : 'Confirm Payout'}
                </Button>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>

      <Dialog open={selectedHistory !== null} onOpenChange={(open) => !open && setSelectedHistory(null)}>
        <DialogContent className="sm:max-w-xl">
          <DialogHeader>
            <DialogTitle className="font-display">Commission Payout Receipt</DialogTitle>
          </DialogHeader>
          {selectedHistory && (
            <div className="max-h-[70vh] overflow-y-auto pr-4">
              <div className="space-y-4 text-sm">
                <div className="rounded-lg border border-mist bg-pearl/40 p-4">
                  <p className="text-xs uppercase tracking-[0.2em] text-sand-ink">Staff Member</p>
                  <p className="mt-1 font-medium text-espresso">
                    {selectedHistory.userName ?? staffDisplayName(selectedHistory.userEmail)}
                  </p>
                  <p className="text-xs text-sand-ink">Role: {selectedHistory.userRole.replace('_', ' ')}</p>
                </div>
                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="rounded-lg border border-mist p-4">
                    <p className="text-xs uppercase tracking-[0.2em] text-sand-ink">Amount</p>
                    <p className="mt-2 font-display text-3xl text-espresso">
                      {formatRupee(commissionPayoutAmount(selectedHistory))}
                    </p>
                  </div>
                  <div className="rounded-lg border border-mist p-4">
                    <p className="text-xs uppercase tracking-[0.2em] text-sand-ink">Paid At</p>
                    <p className="mt-2 text-espresso">
                      {formatCommissionDateTime(selectedHistory.paidAt)}
                    </p>
                  </div>
                </div>
                {selectedHistory.allocation && (
                  <div className="rounded-lg border border-[#2D6A4F]/30 bg-[#E8F3ED] p-4 text-xs text-sand-ink">
                    <p className="font-medium text-espresso">Allocation reconciliation</p>
                    <p className="mt-1">
                      Gross commission settled:{' '}
                      {formatRupee(selectedHistory.allocation.grossAllocated)}
                    </p>
                    <p>
                      Less return adjustments:{' '}
                      {formatRupee(selectedHistory.allocation.adjustmentsSettled)}
                    </p>
                    <p className="font-semibold text-espresso">
                      Net paid: {formatRupee(selectedHistory.allocation.netAllocated)} across{' '}
                      {selectedHistory.allocation.recordCount} record
                      {selectedHistory.allocation.recordCount === 1 ? '' : 's'}
                    </p>
                  </div>
                )}
                <div className="rounded-lg border border-mist p-4 text-sand-ink">
                  <p><span className="font-medium text-espresso">Commission window:</span> {formatCommissionWindow(selectedHistory.periodStart, selectedHistory.periodEnd)}</p>
                  <p><span className="font-medium text-espresso">Payment account:</span> {selectedHistory.paymentAccountName ?? selectedHistory.paymentMethod ?? 'Manual / not specified'}</p>
                  <p><span className="font-medium text-espresso">Proof reference:</span> {selectedHistory.proofReference ?? 'Not recorded'}</p>
                  <p><span className="font-medium text-espresso">Authorised by:</span> {selectedHistory.authorizedByName ?? staffDisplayName(selectedHistory.authorizedByEmail)}</p>
                </div>
                <div className="rounded-lg border border-dashed border-mist bg-pearl/30 p-4">
                  <p className="text-xs uppercase tracking-[0.2em] text-sand-ink">Notes</p>
                  <p className="mt-2 whitespace-pre-wrap text-espresso">{selectedHistory.note ?? 'No notes recorded for this payout.'}</p>
                </div>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
