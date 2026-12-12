'use client';

import { useState, useCallback, useEffect } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import type { UseFormReturn } from 'react-hook-form';
import { standardSchemaResolver } from '@hookform/resolvers/standard-schema';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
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
import { Textarea } from '@/components/ui/textarea';
import { Plus, Pencil, Eye } from 'lucide-react';
import { toast } from 'sonner';
import { CreateExpenseSchema, EXPENSE_CATEGORIES } from '@/lib/validators/expense.validators';
import type { CreateExpenseInput } from '@/lib/validators/expense.validators';
import { formatRupee } from '@/lib/format';
import { staffDisplayName } from '@/lib/utils/staff-name';
import { ErrorBoundary } from '@/components/ErrorBoundary';
import { ReceiptUploader } from '@/components/expenses/ReceiptUploader';
import { formatExpenseDayYmd } from '@/lib/expenses/expense-date';
import { PettyCashFundPicker } from '@/components/expenses/PettyCashFundPicker';
import { ExpenseExportButton } from '@/components/expenses/ExpenseExportButton';
import { ExpenseAccountCell } from '@/components/expenses/ExpenseAccountCell';
import { AccountSelect } from '@/components/payment-accounts/AccountSelect';
import type { PaymentAccount } from '@/components/payment-accounts/paymentAccountTypes';
import { selectFormExpenseCategories } from '@/lib/petty-cash/category-policy';
import { linkForPaymentAccount } from '@/lib/expenses/link';
import { resolveExpenseListState } from '@/lib/expenses/list-state';

// ── Types ────────────────────────────────────────────────────────────────────

interface Expense {
  id: string;
  category: string;
  amount: string;
  description: string;
  receiptImageUrl: string | null;
  pettyCashFundId: string | null;
  paymentAccountId: string | null;
  paymentAccount: { id: string; name: string } | null;
  pettyCashFund: { id: string; name: string } | null;
  expenseDate: string;
  recordedBy: { email: string };
  createdAt: string;
}

interface ExpenseListResponse {
  expenses: Expense[];
  total: number;
  /** Sum across every row matching the filters, not only this page (ARGUS #404). */
  totalAmount: string;
  page: number;
  pageSize: number;
}

// ── Constants ────────────────────────────────────────────────────────────────

const CATEGORIES = EXPENSE_CATEGORIES;

const CATEGORY_LABEL: Record<string, string> = {
  RENT: 'Rent',
  SALARIES: 'Salaries',
  UTILITIES: 'Utilities',
  ADVERTISING: 'Advertising',
  MAINTENANCE: 'Maintenance',
  MISCELLANEOUS: 'Miscellaneous',
  OTHER: 'Other',
  STAFF_MEALS: 'Staff Meals',
  TEA_SUGAR: 'Tea & Sugar',
  OFFICE_STATIONERY: 'Office Stationery',
  TRAVEL: 'Travel',
  STAFF_COMMISSIONS: 'Staff Commissions',
};

const CATEGORY_BADGE_COLORS: Record<string, string> = {
  RENT: 'bg-terracotta text-pearl',
  SALARIES: 'bg-espresso text-pearl',
  UTILITIES: 'bg-mist text-espresso',
  ADVERTISING: 'bg-sand text-espresso',
  MAINTENANCE: 'bg-linen text-espresso',
  MISCELLANEOUS: 'bg-pearl text-espresso border border-mist',
  OTHER: 'bg-pearl text-espresso border border-mist',
  STAFF_MEALS: 'bg-sand text-pearl',
  TEA_SUGAR: 'bg-linen text-espresso',
  OFFICE_STATIONERY: 'bg-mist text-espresso',
  TRAVEL: 'bg-pearl text-espresso border border-mist',
  STAFF_COMMISSIONS: 'bg-terracotta/15 text-terracotta border border-terracotta/30',
};

function formatShortDate(dateStr: string) {
  const d = new Date(dateStr);
  return d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
}

// ── Page ─────────────────────────────────────────────────────────────────────

interface ExpensesPageClientProps {
  canCreate: boolean;
  canApprove: boolean;
  approvalThreshold: number;
  initialFundId?: string | null;
}

export default function ExpensesPageClient({
  canCreate,
  canApprove,
  approvalThreshold,
  initialFundId = null,
}: ExpensesPageClientProps) {
  const queryClient = useQueryClient();

  // Filters
  const [categoryFilter, setCategoryFilter] = useState<string>('ALL');
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [page, setPage] = useState(1);

  // ARGUS #404: description search, debounced so typing does not refetch per
  // keystroke.
  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(search);
      setPage(1);
    }, 300);
    return () => clearTimeout(timer);
  }, [search]);

  // Dialog / Sheet state
  const [createOpen, setCreateOpen] = useState(Boolean(initialFundId) && canCreate);
  const [editExpense, setEditExpense] = useState<Expense | null>(null);
  const [viewExpense, setViewExpense] = useState<Expense | null>(null);
  // M19-01 (D2): explicit manager approval to let a linked expense overdraw the fund.
  const [createOverdraw, setCreateOverdraw] = useState(false);
  const [editOverdraw, setEditOverdraw] = useState(false);

  // ── Query ──
  const buildParams = useCallback(() => {
    const p = new URLSearchParams();
    if (categoryFilter !== 'ALL') p.set('category', categoryFilter);
    if (debouncedSearch.trim()) p.set('search', debouncedSearch.trim());
    if (dateFrom) p.set('dateFrom', dateFrom);
    if (dateTo) p.set('dateTo', dateTo);
    p.set('page', String(page));
    p.set('pageSize', '20');
    return p.toString();
  }, [categoryFilter, debouncedSearch, dateFrom, dateTo, page]);

  const { data, isLoading, isError, error, refetch, isFetching } = useQuery<ExpenseListResponse>({
    queryKey: ['expenses', categoryFilter, debouncedSearch, dateFrom, dateTo, page],
    queryFn: async () => {
      const res = await fetch(`/api/store/expenses?${buildParams()}`);
      const json = await res.json();
      if (!json.success) throw new Error(json.error?.message ?? 'Failed to fetch');
      return json.data;
    },
  });

  const listState = resolveExpenseListState({
    isError,
    isLoading,
    count: data?.expenses?.length ?? 0,
  });

  // Petty cash fund for optional linkage of standalone expenses (doc 36).
  const { data: pettyCash } = useQuery<{
    data: {
      id: string;
      name: string;
      activeCategories: string[];
      paymentAccount?: { id: string; name: string } | null;
    };
    balance: { currentBalance: number };
  } | null>({
    queryKey: ['petty-cash-fund'],
    queryFn: async () => {
      const res = await fetch('/api/store/petty-cash');
      const json = await res.json();
      // ARGUS #408: GET is read-only and returns data:null when the tenant is
      // not configured or has duplicate funds. Do not build a fund picker from
      // an absent fund.
      if (!json.success || !json.data) return null;
      return json;
    },
    retry: false,
  });
  // M19-01 (D2): pass the live balance so the picker can warn before submit.
  const fund = pettyCash
    ? { ...pettyCash.data, currentBalance: pettyCash.balance?.currentBalance }
    : null;

  // Active payment accounts power the optional expense-account link. Linking an
  // expense posts a ledger entry, which is what the Cash Flow page reconciles.
  const { data: paymentAccounts = [] } = useQuery<PaymentAccount[]>({
    queryKey: ['payment-accounts', 'expense-picker'],
    queryFn: async () => {
      const res = await fetch('/api/store/payment-accounts?status=ACTIVE');
      const json = await res.json();
      if (!json.success) return [];
      return (json.data?.accounts ?? []) as PaymentAccount[];
    },
    retry: false,
  });

  const paymentAccountById = new Map(
    paymentAccounts.map((account) => [account.id, account]),
  );

  // ARGUS #400: one authoritative link. Selecting a payment account derives the
  // fund (or clears it); there is no separate fund selector to drift from it.
  const applyAccountLink = (
    form: UseFormReturn<CreateExpenseInput>,
    accountId: string | null,
  ) => {
    const link = linkForPaymentAccount(
      accountId ? (paymentAccountById.get(accountId) ?? null) : null,
    );
    form.setValue('paymentAccountId', link.paymentAccountId);
    form.setValue('pettyCashFundId', link.pettyCashFundId);
    return link;
  };

  // ── Create Form ──
  const createForm = useForm<CreateExpenseInput>({
    resolver: standardSchemaResolver(CreateExpenseSchema),
    defaultValues: {
      category: 'MISCELLANEOUS',
      // ARGUS #404: the schema requires >= 0.01, so start empty rather than
      // seeding 0 (which the form would immediately reject).
      amount: '' as unknown as number,
      description: '',
      expenseDate: formatExpenseDayYmd(),
      pettyCashFundId: initialFundId ?? undefined,
      paymentAccountId: undefined,
    },
  });
  const createFundId = createForm.watch('pettyCashFundId');
  // ARGUS #407: when a fund is selected the form offers only its enabled
  // categories, mirroring the server-side allow-list.
  const createCategoryOptions = selectFormExpenseCategories(
    createFundId ? (fund?.activeCategories ?? null) : null,
  );
  // A fund always settles through its own account; show that account while the
  // form has not explicitly written a paymentAccountId.
  const createPaymentAccountValue =
    createForm.watch('paymentAccountId') ??
    (createFundId ? (fund?.paymentAccount?.id ?? null) : null);

  // A preselected fund may not enable the form's default category. Move to the
  // first enabled option as soon as the fund configuration arrives.
  useEffect(() => {
    if (!createFundId || !fund?.activeCategories) return;
    const enabled = selectFormExpenseCategories(fund.activeCategories);
    const current = createForm.getValues('category');
    const first = enabled[0];
    if (first && !enabled.includes(current)) {
      createForm.setValue('category', first as CreateExpenseInput['category']);
    }
  }, [createFundId, fund?.activeCategories, createForm]);

  const createMutation = useMutation({
    mutationFn: async (data: CreateExpenseInput) => {
      const res = await fetch('/api/store/expenses', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        // M19-01 (D2): ride the manager approval only when an overdraft is pending.
        body: JSON.stringify(
          createOverdraw && createFundId ? { ...data, overdrawApproved: true } : data,
        ),
      });
      const json = await res.json();
      if (!json.success) throw new Error(json.error?.message ?? 'Failed to create');
      return json.data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['expenses'] });
      queryClient.invalidateQueries({ queryKey: ['petty-cash'] });
      queryClient.invalidateQueries({ queryKey: ['petty-cash-fund'] });
      queryClient.invalidateQueries({ queryKey: ['payment-accounts'] });
      queryClient.invalidateQueries({ queryKey: ['cash-flow'] });
      toast.success('Expense created');
      setCreateOpen(false);
      setCreateOverdraw(false);
      createForm.reset();
    },
    onError: (err: Error) => toast.error(err.message),
  });

  // ── Edit Form ──
  const editForm = useForm<CreateExpenseInput>({
    resolver: standardSchemaResolver(CreateExpenseSchema),
  });
  const editFundId = editForm.watch('pettyCashFundId');
  const editPaymentAccountValue =
    editForm.watch('paymentAccountId') ??
    (editFundId ? (fund?.paymentAccount?.id ?? null) : null);
  // Keep the existing (possibly now-disabled) category selectable so a legacy
  // row can still be edited, but only offer the fund's enabled set besides it.
  const editCategoryOptions = (() => {
    const current = editForm.watch('category');
    const enabled = editFundId ? (fund?.activeCategories ?? null) : null;
    const base = selectFormExpenseCategories(enabled);
    return current && !base.includes(current) ? [current, ...base] : base;
  })();

  const editMutation = useMutation({
    mutationFn: async ({ id, data }: { id: string; data: Partial<CreateExpenseInput> }) => {
      const res = await fetch(`/api/store/expenses/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(
          editOverdraw && editFundId ? { ...data, overdrawApproved: true } : data,
        ),
      });
      const json = await res.json();
      if (!json.success) throw new Error(json.error?.message ?? 'Failed to update');
      return json.data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['expenses'] });
      queryClient.invalidateQueries({ queryKey: ['petty-cash'] });
      queryClient.invalidateQueries({ queryKey: ['petty-cash-fund'] });
      queryClient.invalidateQueries({ queryKey: ['payment-accounts'] });
      queryClient.invalidateQueries({ queryKey: ['cash-flow'] });
      toast.success('Expense updated');
      setEditExpense(null);
      setEditOverdraw(false);
    },
    onError: (err: Error) => toast.error(err.message),
  });

  function openEdit(expense: Expense) {
    setEditExpense(expense);
    editForm.reset({
      category: expense.category as CreateExpenseInput['category'],
      amount: parseFloat(expense.amount),
      description: expense.description,
      expenseDate: expense.expenseDate.slice(0, 10),
      receiptImageUrl: expense.receiptImageUrl ?? undefined,
      pettyCashFundId: expense.pettyCashFundId ?? null,
      paymentAccountId: expense.paymentAccountId ?? null,
    });
  }

  // ── Render ─────────────────────────────────────────────────────────────────

  return (
    <div className="space-y-6 p-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="font-display text-2xl font-bold text-espresso">Expenses</h1>
          {canCreate && !canApprove && (
            <p className="mt-1 text-sm text-sand-ink">
              Expenses above {formatRupee(approvalThreshold)} and all edits require manager approval.
            </p>
          )}
        </div>
        <div className="flex items-center gap-2">
          <ExpenseExportButton
            className="border-mist text-espresso"
            dateFrom={dateFrom}
            dateTo={dateTo}
            category={categoryFilter}
            search={debouncedSearch}
          />
        </div>
      </div>

      {/* Filters */}
      <div className="flex flex-wrap items-end gap-4">
        <div className="min-w-56">
          <Label htmlFor="expense-search" className="text-sm text-sand-ink">Description</Label>
          <Input
            id="expense-search"
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search descriptions..."
            className="border-mist"
          />
        </div>
        <div className="w-48">
          <Label className="text-sm text-sand-ink">Category</Label>
          <Select value={categoryFilter} onValueChange={(v) => { setCategoryFilter(v); setPage(1); }}>
            <SelectTrigger className="border-mist">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="ALL">All Categories</SelectItem>
              {CATEGORIES.map((c) => (
                <SelectItem key={c} value={c}>{CATEGORY_LABEL[c] ?? c}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div>
          <Label className="text-sm text-sand-ink">From</Label>
          <Input
            type="date"
            value={dateFrom}
            onChange={(e) => { setDateFrom(e.target.value); setPage(1); }}
            className="w-40 border-mist"
          />
        </div>
        <div>
          <Label className="text-sm text-sand-ink">To</Label>
          <Input
            type="date"
            value={dateTo}
            onChange={(e) => { setDateTo(e.target.value); setPage(1); }}
            className="w-40 border-mist"
          />
        </div>

        {/* Create Dialog */}
        <Dialog open={createOpen} onOpenChange={setCreateOpen}>
          {canCreate && (
            <DialogTrigger asChild>
              <Button className="bg-espresso text-pearl hover:bg-espresso/90">
                <Plus className="mr-2 h-4 w-4" /> Add Expense
              </Button>
            </DialogTrigger>
          )}
          <DialogContent className="sm:max-w-md">
            <DialogHeader>
              <DialogTitle className="font-display text-espresso">Create Expense</DialogTitle>
            </DialogHeader>
            <form
              onSubmit={createForm.handleSubmit((data) => createMutation.mutate(data as CreateExpenseInput))}
              className="space-y-4"
            >
              <div>
                <Label>Category</Label>
                <Select
                  value={createForm.watch('category')}
                  onValueChange={(v) => createForm.setValue('category', v as CreateExpenseInput['category'])}
                >
                  <SelectTrigger className="border-mist">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {createCategoryOptions.map((c) => (
                      <SelectItem key={c} value={c}>{CATEGORY_LABEL[c] ?? c}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div>
                <Label>Amount</Label>
                <Input
                  type="number"
                  step="0.01"
                  min="0.01"
                  placeholder="0.01"
                  {...createForm.register('amount', { valueAsNumber: true })}
                  className="border-mist"
                />
                {createForm.formState.errors.amount && (
                  <p className="text-sm text-terracotta">{createForm.formState.errors.amount.message}</p>
                )}
                {!canApprove && (
                  <p className="mt-1 text-xs text-sand-ink">
                    Amounts above {formatRupee(approvalThreshold)} require manager approval.
                  </p>
                )}
              </div>
              <div>
                <Label>Description</Label>
                <Textarea {...createForm.register('description')} className="border-mist" />
                {createForm.formState.errors.description && (
                  <p className="text-sm text-terracotta">{createForm.formState.errors.description.message}</p>
                )}
              </div>
              <div>
                <Label>Date</Label>
                <Input type="date" {...createForm.register('expenseDate')} className="border-mist" />
              </div>
              <div>
                <Label>Payment Account</Label>
                <AccountSelect
                  accounts={paymentAccounts}
                  value={createPaymentAccountValue}
                  onValueChange={(accountId) => {
                    const link = applyAccountLink(createForm, accountId);
                    if (!link.pettyCashFundId) setCreateOverdraw(false);
                  }}
                  placeholder="Select account"
                />
                {createForm.formState.errors.paymentAccountId && (
                  <p className="mt-1 text-sm text-terracotta">
                    {createForm.formState.errors.paymentAccountId.message}
                  </p>
                )}
                <p className="mt-1 text-xs text-sand-ink">
                  Every expense needs the account the money left.
                  {createFundId
                    ? " A linked petty-cash expense posts to the fund's payment account automatically."
                    : ''}
                </p>
              </div>
              {fund && (
                <PettyCashFundPicker
                  fund={fund}
                  fundId={createForm.watch('pettyCashFundId')}
                  amount={createForm.watch('amount')}
                  overdrawApproved={createOverdraw}
                  onOverdrawChange={setCreateOverdraw}
                />
              )}
              <div>
                <Label>Receipt (optional)</Label>
                <ReceiptUploader
                  value={createForm.watch('receiptImageUrl') ?? undefined}
                  onChange={(url) => createForm.setValue('receiptImageUrl', url)}
                />
              </div>
              <Button type="submit" disabled={createMutation.isPending} className="w-full bg-espresso text-pearl">
                {createMutation.isPending ? 'Creating...' : 'Create Expense'}
              </Button>
            </form>
          </DialogContent>
        </Dialog>
      </div>

      {/* Table */}
      <ErrorBoundary>
      {listState === 'loading' ? (
        <div className="space-y-3">
          {Array.from({ length: 5 }).map((_, i) => (
            <Skeleton key={i} className="h-12 w-full" />
          ))}
        </div>
      ) : listState === 'error' ? (
        <div className="rounded-lg border border-terracotta/40 bg-terracotta/5 p-6">
          <h2 className="font-display text-lg font-semibold text-terracotta">
            Could not load expenses
          </h2>
          <p className="mt-1 text-sm text-sand-ink">
            {error instanceof Error && error.message
              ? error.message
              : 'The expense list could not be loaded.'}
          </p>
          <Button
            variant="outline"
            className="mt-4 border-terracotta/40 text-espresso"
            onClick={() => refetch()}
            disabled={isFetching}
          >
            {isFetching ? 'Retrying...' : 'Retry'}
          </Button>
        </div>
      ) : listState === 'empty' ? (
        <div className="rounded-lg border border-mist p-8 text-center text-sand-ink">
          No expenses found for the selected filters.
        </div>
      ) : (
        <>
          <div className="rounded-lg border border-mist">
            <Table>
              <TableHeader>
                <TableRow className="bg-linen/40">
                  <TableHead className="text-espresso">Date</TableHead>
                  <TableHead className="text-espresso">Category</TableHead>
                  <TableHead className="text-espresso">Description</TableHead>
                  <TableHead className="text-espresso">Account</TableHead>
                  <TableHead className="text-right text-espresso">Amount</TableHead>
                  <TableHead className="text-espresso">Recorded By</TableHead>
                  <TableHead className="text-right text-espresso">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {(data?.expenses ?? []).length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={7} className="py-8 text-center text-sand-ink">
                      No expenses found for the selected filters.
                    </TableCell>
                  </TableRow>
                ) : (
                  (data?.expenses ?? []).map((expense) => (
                    <TableRow key={expense.id} className="hover:bg-linen/20">
                      <TableCell className="font-mono text-sm">{formatShortDate(expense.expenseDate)}</TableCell>
                      <TableCell>
                        <Badge className={CATEGORY_BADGE_COLORS[expense.category] ?? 'bg-pearl text-espresso'}>
                          {CATEGORY_LABEL[expense.category] ?? expense.category}
                        </Badge>
                      </TableCell>
                      <TableCell className="max-w-[200px] truncate">{expense.description}</TableCell>
                      <TableCell className="text-sm text-sand-ink">
                        <ExpenseAccountCell
                          expense={expense}
                          className="hover:text-espresso hover:underline"
                        />
                      </TableCell>
                      <TableCell className="text-right font-mono">{formatRupee(expense.amount)}</TableCell>
                      <TableCell className="text-sm text-sand-ink">{staffDisplayName(expense.recordedBy.email)}</TableCell>
                      <TableCell className="text-right">
                        <div className="flex justify-end gap-1">
                          <Button
                            variant="ghost"
                            size="sm"
                            className="text-espresso"
                            onClick={() => setViewExpense(expense)}
                          >
                            <Eye className="h-4 w-4" />
                          </Button>
                          {canCreate && canApprove && (
                            <Button
                              variant="ghost"
                              size="sm"
                              className="text-espresso"
                              onClick={() => openEdit(expense)}
                            >
                              <Pencil className="h-4 w-4" />
                            </Button>
                          )}
                        </div>
                      </TableCell>
                    </TableRow>
                  ))
                )}
              </TableBody>
            </Table>
          </div>

          {/* Summary Row: filtered grand total, not just this page (ARGUS #404). */}
          {(data?.total ?? 0) > 0 && (
            <div className="flex flex-wrap items-center justify-end gap-3">
              <span className="text-sm text-sand-ink">
                {data?.total} expense{(data?.total ?? 0) === 1 ? '' : 's'} matching the filters
              </span>
              <div className="rounded-lg border border-mist bg-linen/30 px-6 py-3">
                <span className="text-sm text-sand-ink">Filtered total: </span>
                <span className="font-display text-lg font-bold text-espresso">
                  {formatRupee(data?.totalAmount ?? '0.00')}
                </span>
              </div>
            </div>
          )}

          {/* Pagination */}
          {data && data.total > data.pageSize && (
            <div className="flex items-center justify-center gap-2">
              <Button
                variant="outline"
                size="sm"
                disabled={page <= 1}
                onClick={() => setPage((p) => p - 1)}
                className="border-mist"
              >
                Previous
              </Button>
              <span className="text-sm text-sand-ink">
                Page {data.page} of {Math.ceil(data.total / data.pageSize)}
              </span>
              <Button
                variant="outline"
                size="sm"
                disabled={page >= Math.ceil(data.total / data.pageSize)}
                onClick={() => setPage((p) => p + 1)}
                className="border-mist"
              >
                Next
              </Button>
            </div>
          )}
        </>
      )}
      </ErrorBoundary>

      {/* View Dialog */}
      <Dialog open={viewExpense !== null} onOpenChange={(open) => { if (!open) setViewExpense(null); }}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="font-display text-espresso">Expense Details</DialogTitle>
          </DialogHeader>
          {viewExpense && (
            <div className="space-y-3">
              <div className="flex justify-between">
                <span className="text-sand-ink">Category</span>
                <Badge className={CATEGORY_BADGE_COLORS[viewExpense.category] ?? ''}>
                  {CATEGORY_LABEL[viewExpense.category] ?? viewExpense.category}
                </Badge>
              </div>
              <div className="flex justify-between">
                <span className="text-sand-ink">Amount</span>
                <span className="font-mono font-semibold text-espresso">{formatRupee(viewExpense.amount)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-sand-ink">Date</span>
                <span>{formatShortDate(viewExpense.expenseDate)}</span>
              </div>
              <div>
                <span className="text-sand-ink">Description</span>
                <p className="mt-1 text-sm text-espresso">{viewExpense.description}</p>
              </div>
              <div className="flex justify-between">
                <span className="text-sand-ink">Recorded By</span>
                <span className="text-sm">{staffDisplayName(viewExpense.recordedBy.email)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-sand-ink">Account</span>
                <span className="text-sm">
                  <ExpenseAccountCell
                    expense={viewExpense}
                    className="hover:text-espresso hover:underline"
                  />
                </span>
              </div>
              {viewExpense.receiptImageUrl && (
                <div>
                  <span className="text-sand-ink">Receipt</span>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={viewExpense.receiptImageUrl}
                    alt="Receipt"
                    className="mt-2 h-32 w-full rounded border border-mist object-contain"
                  />
                </div>
              )}
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* Edit Sheet */}
      <Sheet open={editExpense !== null} onOpenChange={(open) => { if (!open) setEditExpense(null); }}>
        <SheetContent className="sm:max-w-md">
          <SheetHeader>
            <SheetTitle className="font-display text-espresso">Edit Expense</SheetTitle>
          </SheetHeader>
          {editExpense && (
            <form
              onSubmit={editForm.handleSubmit((formData) =>
                editMutation.mutate({ id: editExpense.id, data: formData }),
              )}
              className="mt-6 space-y-4"
            >
              <div>
                <Label>Category</Label>
                <Select
                  value={editForm.watch('category')}
                  onValueChange={(v) => editForm.setValue('category', v as CreateExpenseInput['category'])}
                >
                  <SelectTrigger className="border-mist">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {editCategoryOptions.map((c) => (
                      <SelectItem key={c} value={c}>{CATEGORY_LABEL[c] ?? c}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div>
                <Label>Amount</Label>
                <Input
                  type="number"
                  step="0.01"
                  min="0.01"
                  {...editForm.register('amount', { valueAsNumber: true })}
                  className="border-mist"
                />
              </div>
              <div>
                <Label>Description</Label>
                <Textarea {...editForm.register('description')} className="border-mist" />
              </div>
              <div>
                <Label>Date</Label>
                <Input type="date" {...editForm.register('expenseDate')} className="border-mist" />
              </div>
              <div>
                <Label>Payment Account</Label>
                <AccountSelect
                  accounts={paymentAccounts}
                  value={editPaymentAccountValue}
                  onValueChange={(accountId) => {
                    const link = applyAccountLink(editForm, accountId);
                    if (!link.pettyCashFundId) setEditOverdraw(false);
                  }}
                  placeholder="Select account"
                  fallbackOption={
                    editExpense?.paymentAccount
                      ? {
                          id: editExpense.paymentAccount.id,
                          label: editExpense.paymentAccount.name,
                        }
                      : editFundId && fund?.paymentAccount
                        ? { id: fund.paymentAccount.id, label: fund.paymentAccount.name }
                        : null
                  }
                />
                <p className="mt-1 text-xs text-sand-ink">
                  Every expense needs the account the money left.
                  {editFundId
                    ? " A linked petty-cash expense posts to the fund's payment account automatically."
                    : ''}
                </p>
              </div>
              {fund && (
                <PettyCashFundPicker
                  fund={fund}
                  fundId={editForm.watch('pettyCashFundId')}
                  amount={editForm.watch('amount')}
                  overdrawApproved={editOverdraw}
                  onOverdrawChange={setEditOverdraw}
                />
              )}
              <div>
                <Label>Receipt (optional)</Label>
                <ReceiptUploader
                  value={editForm.watch('receiptImageUrl') ?? undefined}
                  onChange={(url) => editForm.setValue('receiptImageUrl', url)}
                />
              </div>
              <Button type="submit" disabled={editMutation.isPending} className="w-full bg-espresso text-pearl">
                {editMutation.isPending ? 'Saving...' : 'Save Changes'}
              </Button>
            </form>
          )}
        </SheetContent>
      </Sheet>
    </div>
  );
}
