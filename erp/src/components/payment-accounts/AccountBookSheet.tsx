'use client';

import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { formatRupee } from '@/lib/format';
import { AccountTypeBadge } from './AccountTypeBadge';
import { LedgerPagination } from './LedgerPagination';
import { paymentAccountKeys } from './paymentAccountQueryKeys';
import { buildQuery, getJson } from './paymentAccountApi';
import {
  ENTRY_SOURCE_LABELS,
  formatEntryDate,
  formatEntryTime,
  parseMoney,
  validateBookDateRange,
} from './paymentAccountLabels';
import { LEDGER_SOURCE_FILTERS } from './paymentAccountTypes';
import type {
  AccountBookResult,
  LedgerEntrySource,
  PaymentAccount,
} from './paymentAccountTypes';

const PAGE_SIZE = 25;
const ALL_SOURCES = 'ALL';

interface AccountBookSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The account whose ledger is shown; `null` while the sheet is closed. */
  account: PaymentAccount | null;
}

export function AccountBookSheet({ open, onOpenChange, account }: AccountBookSheetProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {/* Full-viewport dialog: the ledger has a wide table, so a drawer used to
          squeeze columns and hide horizontal context. The dialog is inset by
          1rem on every edge and keeps its own scroll area. */}
      <DialogContent className="top-4 left-4 flex h-[calc(100dvh-2rem)] w-[calc(100vw-2rem)] max-w-none translate-x-0 translate-y-0 flex-col gap-0 overflow-hidden rounded-xl border border-mist bg-pearl p-0 sm:max-w-none">
        {account && <BookBody account={account} />}
      </DialogContent>
    </Dialog>
  );
}

function BookBody({ account }: { account: PaymentAccount }) {
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [source, setSource] = useState<LedgerEntrySource | typeof ALL_SOURCES>(ALL_SOURCES);
  const [page, setPage] = useState(1);

  const filters = {
    accountId: account.id,
    dateFrom,
    dateTo,
    source,
    page,
  };

  // ARGUS #1259: do not send a reversed or malformed range to the API - it used
  // to come back as a valid-looking empty or all-time book.
  const rangeError = validateBookDateRange(dateFrom, dateTo);

  const { data, isLoading, isError, error } = useQuery<AccountBookResult>({
    queryKey: paymentAccountKeys.book(filters),
    enabled: rangeError === null,
    queryFn: () =>
      getJson<AccountBookResult>(
        `/api/store/payment-accounts/${account.id}/book${buildQuery({
          dateFrom,
          dateTo,
          source: source === ALL_SOURCES ? undefined : source,
          page,
          pageSize: PAGE_SIZE,
        })}`,
      ),
  });

  const header = data?.account ?? account;
  const entries = data?.entries ?? [];
  const sums = data?.sums ?? { debit: 0, credit: 0 };
  const balances = data?.balances;

  const resetPage = () => setPage(1);

  return (
    <div className="flex h-full min-h-0 flex-col">
      <DialogHeader className="gap-1 border-b border-mist bg-linen/40 p-4">
        <div className="flex flex-wrap items-center gap-2 pr-8">
          <DialogTitle className="font-display text-lg text-espresso">{header.name}</DialogTitle>
          <AccountTypeBadge type={header.type} />
          {header.status === 'CLOSED' && (
            <Badge className="border border-mist bg-pearl font-body text-sand-ink">Closed</Badge>
          )}
        </div>
        <DialogDescription className="font-body text-xs text-sand-ink">
          {header.accountNumber ? (
            <span className="font-mono">{header.accountNumber}</span>
          ) : (
            'Account book - every ledger entry for this account.'
          )}
        </DialogDescription>
        <p className="font-body text-sm text-sand-ink">
          Current balance (all time):{' '}
          <span className="font-mono text-base font-semibold text-espresso">
            {formatRupee(header.balance)}
          </span>
        </p>
        {header.details && header.details.length > 0 && (
          <dl className="flex flex-wrap gap-x-5 gap-y-1 pt-1">
            {header.details.map((detail, index) => (
              <div key={`${detail.label}-${index}`}>
                <dt className="font-body text-[10px] uppercase tracking-wide text-mist-ink">
                  {detail.label || 'Detail'}
                </dt>
                <dd className="font-body text-xs text-espresso">{detail.value || '-'}</dd>
              </div>
            ))}
          </dl>
        )}
      </DialogHeader>

      <div className="flex flex-wrap items-end gap-3 border-b border-mist p-4">
        <div>
          <Label htmlFor="book-date-from" className="font-body text-xs text-sand-ink">
            From
          </Label>
          <Input
            id="book-date-from"
            type="date"
            value={dateFrom}
            onChange={(event) => {
              setDateFrom(event.target.value);
              resetPage();
            }}
            className="mt-1 w-40 border-mist"
          />
        </div>
        <div>
          <Label htmlFor="book-date-to" className="font-body text-xs text-sand-ink">
            To
          </Label>
          <Input
            id="book-date-to"
            type="date"
            value={dateTo}
            onChange={(event) => {
              setDateTo(event.target.value);
              resetPage();
            }}
            className="mt-1 w-40 border-mist"
          />
        </div>
        <div>
          <Label htmlFor="book-source" className="font-body text-xs text-sand-ink">
            Source
          </Label>
          <Select
            value={source}
            onValueChange={(next) => {
              setSource(next as LedgerEntrySource | typeof ALL_SOURCES);
              resetPage();
            }}
          >
            <SelectTrigger id="book-source" className="mt-1 w-52 border-mist">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL_SOURCES}>All sources</SelectItem>
              {LEDGER_SOURCE_FILTERS.map((option) => (
                <SelectItem key={option} value={option}>
                  {ENTRY_SOURCE_LABELS[option]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto p-4">
        {rangeError ? (
          <p role="alert" className="font-body text-sm text-[#9B2226]">
            {rangeError}
          </p>
        ) : isLoading ? (
          <div className="space-y-2">
            {Array.from({ length: 6 }).map((_, index) => (
              <Skeleton key={index} className="h-10 w-full" />
            ))}
          </div>
        ) : isError ? (
          <p className="font-body text-sm text-[#9B2226]">
            {error instanceof Error ? error.message : 'Could not load the account book'}
          </p>
        ) : (
          <div className="rounded-lg border border-mist bg-pearl">
            <Table>
              <TableHeader>
                <TableRow className="bg-linen/40">
                  <TableHead className="text-espresso">Date / recorded</TableHead>
                  <TableHead className="text-espresso">Description</TableHead>
                  <TableHead className="text-espresso">Source</TableHead>
                  <TableHead className="text-right text-espresso">Debit</TableHead>
                  <TableHead className="text-right text-espresso">Credit</TableHead>
                  <TableHead className="text-right text-espresso">Balance</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {entries.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={6} className="py-8 text-center font-body text-sand-ink">
                      No entries for the selected filters.
                    </TableCell>
                  </TableRow>
                ) : (
                  entries.map((entry) => (
                    <TableRow key={entry.id} className="hover:bg-linen/20">
                      <TableCell className="whitespace-nowrap font-mono text-xs">
                        <div>{formatEntryDate(entry.entryDate)}</div>
                        <div className="text-[10px] text-mist-ink">
                          rec {formatEntryTime(entry.createdAt)}
                        </div>
                      </TableCell>
                      <TableCell className="max-w-xs truncate font-body">
                        {entry.description}
                      </TableCell>
                      <TableCell className="font-body text-xs text-sand-ink">
                        {ENTRY_SOURCE_LABELS[entry.ledgerKind ?? entry.source]}
                      </TableCell>
                      <TableCell className="text-right font-mono text-xs">
                        {parseMoney(entry.debit) === 0 ? '-' : formatRupee(entry.debit)}
                      </TableCell>
                      <TableCell className="text-right font-mono text-xs">
                        {parseMoney(entry.credit) === 0 ? '-' : formatRupee(entry.credit)}
                      </TableCell>
                      <TableCell className="text-right font-mono text-xs text-espresso">
                        {formatRupee(entry.balanceAfter)}
                      </TableCell>
                    </TableRow>
                  ))
                )}
              </TableBody>
            </Table>
          </div>
        )}

        {!rangeError && !isLoading && !isError && (
          <div className="mt-3 rounded-lg border border-mist bg-linen/30 px-4 py-2">
            {balances?.hasDateFilter && (
              <div className="mb-2 flex flex-wrap items-center justify-end gap-6 border-b border-mist pb-2 font-body text-sm">
                <span className="text-sand-ink">
                  Opening balance:{' '}
                  <span className="font-mono text-espresso">
                    {formatRupee(balances.opening)}
                  </span>
                </span>
                <span className="text-sand-ink">
                  Closing balance:{' '}
                  <span className="font-mono font-semibold text-espresso">
                    {formatRupee(balances.closing)}
                  </span>
                </span>
              </div>
            )}
            <div className="flex flex-wrap items-center justify-end gap-6 font-body text-sm">
              <span className="text-sand-ink">
                Total debit:{' '}
                <span className="font-mono text-espresso">{formatRupee(sums.debit)}</span>
              </span>
              <span className="text-sand-ink">
                Total credit:{' '}
                <span className="font-mono text-espresso">{formatRupee(sums.credit)}</span>
              </span>
              <span className="text-sand-ink">
                Net:{' '}
                <span className="font-mono font-semibold text-espresso">
                  {formatRupee(sums.debit - sums.credit)}
                </span>
              </span>
            </div>
          </div>
        )}

        {!rangeError && !isLoading && !isError && data && (
          <div className="mt-3">
            <LedgerPagination
              page={data.page}
              pageSize={data.pageSize}
              total={data.total}
              totalPages={data.totalPages}
              onPageChange={setPage}
            />
          </div>
        )}
      </div>
    </div>
  );
}
