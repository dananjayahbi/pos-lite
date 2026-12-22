'use client';

import { useDeferredValue, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { AlertTriangle, ChevronDown, ChevronRight, RefreshCw } from 'lucide-react';
import { usePermissions } from '@/hooks/usePermissions';
import { PERMISSIONS } from '@/lib/constants/permissions';
import { useReconciliation } from '@/hooks/delivery';
import { formatRupee } from '@/lib/format';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { LedgerTable } from '@/components/delivery/reconciliation/LedgerTable';
import { StatementCheckSettle } from '@/components/delivery/reconciliation/StatementCheckSettle';
import type { StatementImportHistoryItem } from '@/components/delivery/reconciliation/ImportHistory';

type ReconciliationTab = 'check' | 'ledger';

interface AgingSummary {
  buckets: { under7: number; under14: number; overdue: number };
  count: number;
  totalPendingCod: number;
}

interface AuditReport {
  byStatus: Record<string, { count: number; variance: number; netPayout: number }>;
  totals: { audited: number; totalVariance: number; totalNetPayout: number };
}

interface LedgerEntry {
  id: string;
  waybillId?: string | null;
  expectedCod: number | string;
  status: string;
  matchMethod?: string | null;
  expectedNetPayout?: number | string | null;
  settledAmount?: number | string | null;
  settledAt?: string | null;
  discrepancyNote?: string | null;
  discrepancyCategory?: string | null;
  discrepancyAmount?: number | string | null;
  auditStatus?: string | null;
  disputes?: { id: string; status?: string | null }[];
  delivery?: { orderRef?: string | null } | null;
}

interface ReconciliationData {
  items?: LedgerEntry[];
  total?: number;
  aging?: AgingSummary;
  discrepancySummary?: Record<string, number>;
  audit?: AuditReport;
  openDisputes?: number;
  imports?: StatementImportHistoryItem[];
}

interface PaymentAccountSummary {
  type: string;
  status: string;
  balance: string | number;
}

const LEDGER_PAGE_SIZE = 50;
const NEEDS_ATTENTION_STATUSES = 'PENDING_SETTLEMENT,PARTIAL_MATCH,DISCREPANCY,DISPUTED';

const LEDGER_STATUS_OPTIONS = [
  { value: '__attention', label: 'Needs attention' },
  { value: '__all', label: 'All statuses' },
  { value: 'PENDING_SETTLEMENT', label: 'Pending' },
  { value: 'MATCHED', label: 'Matched' },
  { value: 'PARTIAL_MATCH', label: 'Partial' },
  { value: 'DISCREPANCY', label: 'Discrepancy' },
  { value: 'DISPUTED', label: 'Disputed' },
  { value: 'CLEARED', label: 'Cleared' },
] as const;

const DISCREPANCY_CATEGORY_OPTIONS = [
  { value: '__all', label: 'All categories' },
  { value: 'UNPAID', label: 'Unpaid' },
  { value: 'UNDERPAID', label: 'Underpaid' },
  { value: 'UNAUTHORIZED_DEDUCTION', label: 'Unauthorized deduction' },
  { value: 'OVER_RECEIVED', label: 'Over-received' },
  { value: 'UNKNOWN', label: 'Unknown' },
] as const;

const CATEGORY_CARDS: { key: string; label: string; tone: string }[] = [
  { key: 'UNPAID', label: 'Unpaid', tone: 'text-terracotta' },
  { key: 'UNDERPAID', label: 'Underpaid', tone: 'text-espresso' },
  { key: 'UNAUTHORIZED_DEDUCTION', label: 'Unauthorized deductions', tone: 'text-violet-700' },
  { key: 'OVER_RECEIVED', label: 'Over-received', tone: 'text-blue-700' },
];

const AUDIT_CARDS: { key: string; label: string; tone: string }[] = [
  { key: 'COMPLIANT', label: 'Compliant', tone: 'text-green-700' },
  { key: 'OVER_CHARGED', label: 'Over-charged', tone: 'text-red-700' },
  { key: 'UNDER_CHARGED', label: 'Under-charged', tone: 'text-blue-700' },
];

function SummaryCard({
  label,
  value,
  hint,
  loading,
  tone,
}: {
  label: string;
  value: string;
  hint?: string | undefined;
  loading?: boolean | undefined;
  tone?: string | undefined;
}) {
  return (
    <Card className="border-mist">
      <CardContent className="space-y-1 pt-4">
        <p className="font-body text-xs font-medium uppercase tracking-wide text-espresso/60">
          {label}
        </p>
        {loading ? (
          <Skeleton className="h-7 w-24" />
        ) : (
          <p className={`font-display text-2xl font-bold ${tone ?? 'text-espresso'}`}>{value}</p>
        )}
        {hint ? <p className="font-body text-xs text-espresso/50">{hint}</p> : null}
      </CardContent>
    </Card>
  );
}

/**
 * COD Reconciliation workspace:
 *  - Statement Check & Settle: prerequisites, one statement upload, dry-run
 *    check and explicit confirm-to-settle in one place
 *  - COD Ledger: needs-attention receivables first, with filters and pagination
 */
export function ReconciliationClient({
  initialTab = 'check',
}: {
  initialTab?: ReconciliationTab;
}) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { hasPermission } = usePermissions();
  const canView = hasPermission(PERMISSIONS.DELIVERY.viewReconciliation);
  const canImport = hasPermission(PERMISSIONS.DELIVERY.importRemittance);
  const canViewPaymentAccounts = hasPermission(
    PERMISSIONS.PAYMENT_ACCOUNT.managePaymentAccount,
  );

  const [activeTab, setActiveTab] = useState<ReconciliationTab>(initialTab);
  const [ledgerStatus, setLedgerStatus] = useState<string>('__all');
  const [ledgerCategory, setLedgerCategory] = useState<string>('__all');
  const [ledgerSearch, setLedgerSearch] = useState('');
  const deferredSearch = useDeferredValue(ledgerSearch.trim());
  const [ledgerPage, setLedgerPage] = useState(1);
  const [showBreakdown, setShowBreakdown] = useState(true);

  const ledgerFilters = useMemo(
    () => ({
      ...(ledgerStatus === '__attention'
        ? { statuses: NEEDS_ATTENTION_STATUSES }
        : ledgerStatus !== '__all'
          ? { status: ledgerStatus }
          : {}),
      ...(ledgerCategory !== '__all' ? { category: ledgerCategory } : {}),
      ...(deferredSearch ? { search: deferredSearch } : {}),
      page: ledgerPage,
      limit: LEDGER_PAGE_SIZE,
    }),
    [ledgerStatus, ledgerCategory, deferredSearch, ledgerPage],
  );

  const {
    data,
    isLoading,
    isError,
    error,
    isFetching,
    refetch,
    previewCsv,
    importCsv,
    compareStatement,
    openDispute,
    updateDispute,
  } = useReconciliation(ledgerFilters);

  const accountsQuery = useQuery<PaymentAccountSummary[]>({
    queryKey: ['payment-accounts', 'cod-summary'],
    enabled: canViewPaymentAccounts,
    staleTime: 30_000,
    queryFn: async () => {
      const res = await fetch('/api/store/payment-accounts?status=ACTIVE');
      const json = (await res.json()) as {
        success: boolean;
        data?: { accounts?: PaymentAccountSummary[] };
      };
      if (!json.success) throw new Error('Failed to fetch payment accounts');
      return json.data?.accounts ?? [];
    },
  });

  if (!canView) {
    return (
      <Card className="border-mist">
        <CardContent className="p-8 text-center text-sm text-espresso/60">
          You do not have permission to view reconciliation.
        </CardContent>
      </Card>
    );
  }

  // ARGUS #1262: a failed fetch must never look like a reconciled zero.
  if (isError) {
    return (
      <div className="space-y-6">
        <div>
          <h1 className="font-display text-2xl font-bold text-espresso">COD Reconciliation</h1>
          <p className="text-sm text-espresso/60">
            Expected COD receivables vs Trans Express remittance statements.
          </p>
        </div>
        <Card className="border-red-200 bg-red-50" role="alert">
          <CardContent className="flex flex-col items-start gap-3 p-6">
            <div className="flex items-center gap-2 text-red-800">
              <AlertTriangle className="h-5 w-5 shrink-0" />
              <p className="font-display text-base font-semibold">
                Reconciliation could not be loaded
              </p>
            </div>
            <p className="text-sm text-red-800/80">
              {error instanceof Error && error.message
                ? error.message
                : 'The reconciliation data could not be fetched. The figures are unavailable - not zero.'}
            </p>
            <p className="text-xs text-red-800/70">
              Importing a statement, comparing it and exporting the ledger are disabled until the
              data loads.
            </p>
            <Button
              variant="outline"
              onClick={() => void refetch()}
              className="border-red-300 text-red-800 hover:bg-red-100"
            >
              <RefreshCw className="mr-2 h-4 w-4" />
              Retry
            </Button>
          </CardContent>
        </Card>
      </div>
    );
  }

  const reconciliation = (data as ReconciliationData | undefined) ?? {};
  const entries = reconciliation.items ?? [];
  const total = reconciliation.total ?? entries.length;
  const aging = reconciliation.aging;
  const discrepancySummary = reconciliation.discrepancySummary ?? {};
  const audit = reconciliation.audit;
  const imports = reconciliation.imports ?? [];
  const discrepancyTotal = Object.values(discrepancySummary).reduce(
    (sum, count) => sum + count,
    0,
  );
  const codAccounts = (accountsQuery.data ?? []).filter(
    (account) => account.type === 'COURIER' && account.status === 'ACTIVE',
  );
  const codBalance = codAccounts.reduce(
    (sum, account) => sum + (Number(account.balance) || 0),
    0,
  );
  const totalPages = Math.max(1, Math.ceil(total / LEDGER_PAGE_SIZE));

  const handleTabChange = (value: string) => {
    const next: ReconciliationTab = value === 'ledger' ? 'ledger' : 'check';
    setActiveTab(next);
    const params = new URLSearchParams(searchParams.toString());
    if (next === 'check') params.delete('tab');
    else params.set('tab', 'ledger');
    const qs = params.toString();
    router.replace(qs ? `/delivery/reconciliation?${qs}` : '/delivery/reconciliation', {
      scroll: false,
    });
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold text-espresso">COD Reconciliation</h1>
          <p className="mt-1 text-sm text-espresso/60">
            Settle Trans Express COD statements, check differences and review the ledger.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => void refetch()}
            disabled={isFetching}
          >
            <RefreshCw className={`mr-1.5 h-4 w-4 ${isFetching ? 'animate-spin' : ''}`} />
            Refresh
          </Button>
          {canViewPaymentAccounts && (
            <Button variant="outline" size="sm" asChild>
              <Link href="/payment-accounts">Payment Accounts</Link>
            </Button>
          )}
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <SummaryCard
          label="Pending COD"
          value={formatRupee(aging?.totalPendingCod ?? 0)}
          hint={
            aging
              ? `${aging.count} entr${aging.count === 1 ? 'y' : 'ies'} · ${aging.buckets.overdue} overdue`
              : undefined
          }
          loading={isLoading}
        />
        <SummaryCard
          label="COD accounts"
          value={canViewPaymentAccounts ? formatRupee(codBalance) : '-'}
          hint="Active courier clearing accounts"
          loading={isLoading || accountsQuery.isLoading}
        />
        <SummaryCard
          label="Discrepancies"
          value={String(discrepancyTotal)}
          hint={discrepancyTotal > 0 ? 'Needs follow-up or dispute' : 'None'}
          tone={discrepancyTotal > 0 ? 'text-terracotta' : 'text-espresso'}
          loading={isLoading}
        />
        <SummaryCard
          label="Open disputes"
          value={String(reconciliation.openDisputes ?? 0)}
          hint="Waiting for courier resolution"
          loading={isLoading}
        />
      </div>

      <Tabs value={activeTab} onValueChange={handleTabChange} className="gap-4">
        <TabsList>
          <TabsTrigger value="check" className="font-body px-3" data-testid="recon-tab-check">
            Statement Check &amp; Settle
          </TabsTrigger>
          <TabsTrigger value="ledger" className="font-body px-3" data-testid="recon-tab-ledger">
            COD Ledger
          </TabsTrigger>
        </TabsList>

        <TabsContent value="check" className="space-y-4">
          <StatementCheckSettle
            canImport={canImport}
            canVerifyAccounts={canViewPaymentAccounts}
            imports={imports}
            codAccountCount={codAccounts.length}
            codAccountsLoading={accountsQuery.isLoading}
            codAccountsError={accountsQuery.isError}
            onPreview={(file) => previewCsv.mutateAsync(file)}
            onCompare={(input) => compareStatement.mutateAsync(input)}
            onImport={(file) => importCsv.mutateAsync(file)}
          />
        </TabsContent>

        <TabsContent value="ledger" className="space-y-4">
          <Card className="border-mist">
            <CardHeader className="flex-row flex-wrap items-center justify-between gap-2 space-y-0">
              <div>
                <CardTitle className="font-display text-lg">COD Ledger</CardTitle>
                <p className="mt-1 text-xs text-espresso/60">
                  {ledgerStatus === '__attention'
                    ? 'Showing entries that need attention. Choose All statuses to see settled items.'
                    : ledgerStatus === '__all'
                      ? 'Showing all ledger entries. Choose Needs attention to focus on open items.'
                      : `${total} entr${total === 1 ? 'y' : 'ies'} in this view.`}
                </p>
              </div>
              <span className="shrink-0 text-xs text-espresso/50">
                {total} {total === 1 ? 'entry' : 'entries'}
              </span>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="flex flex-wrap items-center gap-2">
                <Input
                  value={ledgerSearch}
                  onChange={(event) => {
                    setLedgerSearch(event.target.value);
                    setLedgerPage(1);
                  }}
                  placeholder="Search order ref or waybill"
                  aria-label="Search COD ledger"
                  className="w-full sm:w-64"
                />
                <Select
                  value={ledgerStatus}
                  onValueChange={(value) => {
                    setLedgerStatus(value);
                    setLedgerPage(1);
                  }}
                >
                  <SelectTrigger className="w-full sm:w-44" aria-label="Ledger status filter">
                    <SelectValue placeholder="All statuses" />
                  </SelectTrigger>
                  <SelectContent>
                    {LEDGER_STATUS_OPTIONS.map((option) => (
                      <SelectItem key={option.value} value={option.value}>
                        {option.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Select
                  value={ledgerCategory}
                  onValueChange={(value) => {
                    setLedgerCategory(value);
                    setLedgerPage(1);
                  }}
                >
                  <SelectTrigger className="w-full sm:w-52" aria-label="Ledger category filter">
                    <SelectValue placeholder="All categories" />
                  </SelectTrigger>
                  <SelectContent>
                    {DISCREPANCY_CATEGORY_OPTIONS.map((option) => (
                      <SelectItem key={option.value} value={option.value}>
                        {option.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="rounded-lg border border-mist/70 bg-linen/30 px-3 py-2">
                <button
                  type="button"
                  onClick={() => setShowBreakdown((current) => !current)}
                  aria-expanded={showBreakdown}
                  className="flex w-full items-center justify-between gap-2 text-left font-body text-xs font-medium text-espresso/70"
                >
                  <span>Breakdown and quality checks</span>
                  {showBreakdown ? (
                    <ChevronDown className="h-4 w-4 shrink-0 text-espresso/50" />
                  ) : (
                    <ChevronRight className="h-4 w-4 shrink-0 text-espresso/50" />
                  )}
                </button>
                {showBreakdown && (
                  <div className="mt-3 space-y-3">
                    <div className="space-y-0.5">
                      <p className="font-body text-[11px] font-medium uppercase tracking-wide text-espresso/50">
                        Overall totals for all ledger entries
                      </p>
                      <p className="font-body text-[11px] text-espresso/45">
                        These cards do not change with the ledger filters.
                      </p>
                    </div>
                    <div className="grid auto-rows-fr grid-cols-2 gap-2 sm:grid-cols-4 xl:grid-cols-7">
                      {CATEGORY_CARDS.map((card) => (
                        <div
                          key={card.key}
                          className="flex h-full min-w-0 flex-col justify-start gap-0.5 rounded-md border border-mist bg-white/70 px-3 py-2"
                        >
                          <p className="font-body text-[11px] leading-tight text-espresso/55">
                            {card.label}
                          </p>
                          <p className={`font-display text-lg font-bold leading-tight ${card.tone}`}>
                            {discrepancySummary[card.key] ?? 0}
                          </p>
                        </div>
                      ))}
                      {AUDIT_CARDS.map((card) => {
                        const stat = audit?.byStatus[card.key];
                        return (
                          <div
                            key={card.key}
                            className="flex h-full min-w-0 flex-col justify-start gap-0.5 rounded-md border border-mist bg-white/70 px-3 py-2"
                          >
                            <p className="font-body text-[11px] leading-tight text-espresso/55">
                              {card.label}
                            </p>
                            <p className={`font-display text-lg font-bold leading-tight ${card.tone}`}>
                              {stat?.count ?? 0}
                            </p>
                            <p className="font-body text-[10px] leading-tight text-espresso/45">
                              {stat ? formatRupee(Math.abs(stat.variance)) : '-'}
                            </p>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>

              {isLoading ? (
                <div className="space-y-2">
                  {Array.from({ length: 5 }).map((_, index) => (
                    <Skeleton key={index} className="h-12 w-full" />
                  ))}
                </div>
              ) : (
                <LedgerTable
                  entries={entries}
                  canDispute={canImport}
                  onOpenDispute={(input) => openDispute.mutate(input)}
                  onUpdateDispute={(input) => updateDispute.mutate(input)}
                />
              )}

              {total > LEDGER_PAGE_SIZE && (
                <div className="flex flex-wrap items-center justify-between gap-2 font-body text-sm text-espresso/60">
                  <span>
                    Page {Math.min(ledgerPage, totalPages)} of {totalPages}
                  </span>
                  <div className="flex gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => setLedgerPage((current) => Math.max(1, current - 1))}
                      disabled={ledgerPage <= 1 || isFetching}
                    >
                      Previous
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() =>
                        setLedgerPage((current) => Math.min(totalPages, current + 1))
                      }
                      disabled={ledgerPage >= totalPages || isFetching}
                    >
                      Next
                    </Button>
                  </div>
                </div>
              )}
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>
    </div>
  );
}
