'use client';

import { useRef, useState } from 'react';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { AlertTriangle, CheckCircle2, Loader2, RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { usePermissions } from '@/hooks/usePermissions';
import { PERMISSIONS } from '@/lib/constants/permissions';
import type { DeliveryComparisonReport } from '@/lib/services/reconciliation-compare.core';
import { StatementComparison } from './StatementComparison';
import {
  ImportHistory,
  type StatementImportHistoryItem,
} from './ImportHistory';

interface PreviewPayload {
  fileName?: string;
  rowCount: number;
  matchableCount: number;
  unmatchedCount: number;
  previewRows?: unknown[];
}

interface ImportResultSummary {
  rowCount?: number;
  matchedCount?: number;
  discrepancyCount?: number;
  unmatchedCount?: number;
}

interface CourierAccountShape {
  env?: string | null;
  email?: string | null;
  password?: string | null;
  apiKey?: string | null;
  isActive?: boolean | null;
}

interface RateCardShape {
  isActive?: boolean;
  baseRate?: string | number;
  extraKgRate?: string | number;
  freeBaseWeightKg?: string | number;
}

interface StatementCheckSettleProps {
  canImport: boolean;
  canVerifyAccounts: boolean;
  imports: StatementImportHistoryItem[];
  codAccountCount: number;
  codAccountsLoading: boolean;
  codAccountsError: boolean;
  onPreview: (file: File) => Promise<PreviewPayload>;
  onCompare: (input: {
    file: File;
    from: string;
    to: string;
    autoRange?: boolean;
  }) => Promise<DeliveryComparisonReport>;
  onImport: (file: File) => Promise<unknown>;
}

interface Prerequisite {
  key: string;
  label: string;
  ok: boolean | null;
  hint: string;
  href?: string;
  linkLabel?: string;
}

function currentMonthRange(): { from: string; to: string } {
  const now = new Date();
  const year = now.getUTCFullYear();
  const month = now.getUTCMonth();
  const first = new Date(Date.UTC(year, month, 1)).toISOString().slice(0, 10);
  const last = new Date(Date.UTC(year, month + 1, 0)).toISOString().slice(0, 10);
  return { from: first, to: last };
}

function prerequisiteTone(ok: boolean | null): string {
  if (ok === null) return 'border-mist bg-white/60';
  return ok ? 'border-green-200 bg-green-50/60' : 'border-red-200 bg-red-50/60';
}

/**
 * One-upload COD statement flow: prerequisites, parse preview, dry-run compare
 * and the explicit confirm-to-settle action all live on the same page.
 */
export function StatementCheckSettle({
  canImport,
  canVerifyAccounts,
  imports,
  codAccountCount,
  codAccountsLoading,
  codAccountsError,
  onPreview,
  onCompare,
  onImport,
}: StatementCheckSettleProps) {
  const { hasPermission } = usePermissions();
  const canReadCourier = hasPermission(PERMISSIONS.DELIVERY.manageCourierSettings);
  const canReadRateCard = hasPermission(PERMISSIONS.DELIVERY.manageRateCard);

  const courierQuery = useQuery<CourierAccountShape | null>({
    queryKey: ['reconciliation-prerequisite', 'courier-settings'],
    enabled: canReadCourier,
    staleTime: 60_000,
    queryFn: async () => {
      const res = await fetch('/api/store/delivery/settings');
      const json = (await res.json()) as { success: boolean; data?: CourierAccountShape };
      if (!json.success) throw new Error('Failed to load courier settings');
      return json.data ?? null;
    },
  });

  const rateCardQuery = useQuery<RateCardShape | null>({
    queryKey: ['reconciliation-prerequisite', 'ratecard'],
    enabled: canReadRateCard,
    staleTime: 60_000,
    queryFn: async () => {
      const res = await fetch('/api/store/delivery/ratecard');
      const json = (await res.json()) as { success?: boolean; data?: RateCardShape | null };
      if (!json.success) throw new Error('Failed to load rate card');
      return json.data ?? null;
    },
  });

  const inputRef = useRef<HTMLInputElement>(null);
  const checkSeqRef = useRef(0);
  const [file, setFile] = useState<File | null>(null);
  const [report, setReport] = useState<DeliveryComparisonReport | null>(null);
  const [preview, setPreview] = useState<PreviewPayload | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);
  const [importing, setImporting] = useState(false);
  const [importResult, setImportResult] = useState<ImportResultSummary | null>(null);

  const courier = courierQuery.data ?? null;
  const hasCourierCredential =
    courier?.env === 'PRODUCTION'
      ? Boolean(courier.apiKey)
      : Boolean(courier?.email && courier?.password);
  const courierOk = !canReadCourier
    ? true
    : courier
      ? Boolean(courier.isActive && hasCourierCredential)
      : courierQuery.isLoading
        ? null
        : false;
  const courierHint = !canReadCourier
    ? 'Hidden for your role. Ask the owner to confirm it is active.'
    : !courier
      ? 'Save the Trans Express account and credentials.'
      : !courier.isActive
        ? 'Turn on Account active and save.'
        : !hasCourierCredential
          ? courier.env === 'PRODUCTION'
            ? 'Production API key is missing.'
            : 'Staging email and password are missing.'
          : `Active (${courier.env === 'PRODUCTION' ? 'Production' : 'Staging'}).`;

  const rateCard = rateCardQuery.data ?? null;
  const rateCardOk = !canReadRateCard
    ? true
    : rateCardQuery.isLoading
      ? null
      : Boolean(rateCard && rateCard.isActive !== false);
  const rateCardHint = !canReadRateCard
    ? 'Hidden for your role. Ask the owner to confirm it is active.'
    : !rateCard && !rateCardQuery.isLoading
      ? 'No active Rate Card found.'
      : rateCard
        ? `Base Rs ${rateCard.baseRate ?? '-'} · Extra kg Rs ${rateCard.extraKgRate ?? '-'} · Free base ${rateCard.freeBaseWeightKg ?? '-'} kg.`
        : 'Checking Rate Card...';

  const codAccountsOk = !canVerifyAccounts
    ? true
    : codAccountsLoading
      ? null
      : Boolean(!codAccountsError && codAccountCount > 0);
  const codAccountsHint = !canVerifyAccounts
    ? 'Payment Accounts hidden for your role.'
    : codAccountsError
      ? 'Could not load Payment Accounts.'
      : codAccountCount > 0
        ? `${codAccountCount} active courier clearing account${codAccountCount === 1 ? '' : 's'}.`
        : 'Add an active COURIER account in Payment Accounts.';

  const prerequisites: Prerequisite[] = [
    {
      key: 'courier',
      label: 'Courier account',
      ok: courierOk,
      hint: canReadCourier && courierQuery.isError ? 'Could not load courier settings.' : courierHint,
      href: '/delivery/settings',
      linkLabel: 'Courier Settings',
    },
    {
      key: 'ratecard',
      label: 'Rate Card',
      ok: rateCardOk,
      hint:
        canReadRateCard && rateCardQuery.isError ? 'Could not load Rate Card.' : rateCardHint,
      href: '/delivery/rate-card',
      linkLabel: 'Rate Card',
    },
    {
      key: 'cod-account',
      label: 'COD clearing account',
      ok: codAccountsOk,
      hint: codAccountsHint,
      href: '/payment-accounts',
      linkLabel: 'Payment Accounts',
    },
    {
      key: 'import-permission',
      label: 'Import permission',
      ok: canImport,
      hint: canImport
        ? 'You can confirm imports and settle matched entries.'
        : 'Your account needs the remittance import permission.',
      href: '/settings/users',
      linkLabel: 'Team & Permissions',
    },
  ];
  const prerequisitesLoading = prerequisites.some((item) => item.ok === null);
  const prerequisitesFailed = prerequisites.filter((item) => item.ok === false);
  const prerequisitesReady = !prerequisitesLoading && prerequisitesFailed.length === 0;

  const resetStatement = () => {
    checkSeqRef.current += 1;
    setFile(null);
    setReport(null);
    setPreview(null);
    setError(null);
    setImportResult(null);
    setChecking(false);
    setImporting(false);
    if (inputRef.current) inputRef.current.value = '';
  };

  const checkFile = async (selected: File) => {
    const seq = ++checkSeqRef.current;
    setFile(selected);
    setChecking(true);
    setError(null);
    setReport(null);
    setPreview(null);
    setImportResult(null);
    try {
      const range = currentMonthRange();
      const [previewData, reportData] = await Promise.all([
        onPreview(selected),
        onCompare({
          file: selected,
          from: range.from,
          to: range.to,
          autoRange: true,
        }),
      ]);
      if (seq !== checkSeqRef.current) return;
      setPreview(previewData);
      setReport(reportData);
    } catch (cause) {
      if (seq !== checkSeqRef.current) return;
      setReport(null);
      setPreview(null);
      setError(cause instanceof Error ? cause.message : 'Could not check the statement');
    } finally {
      if (seq === checkSeqRef.current) setChecking(false);
    }
  };

  const handleFileChange = (selected: File | undefined) => {
    if (!selected) return;
    void checkFile(selected);
  };

  const handleRetryCheck = () => {
    if (!file) return;
    void checkFile(file);
  };

  const handleConfirmImport = async () => {
    if (!file || !preview || !report || !canImport) return;
    setImporting(true);
    setError(null);
    try {
      const result = await onImport(file);
      setImportResult((result as ImportResultSummary | null) ?? {});
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not import the statement');
    } finally {
      setImporting(false);
    }
  };

  const uploadDisabled = !prerequisitesReady || importing;
  const hasCheckContent = Boolean(file || report || preview || error || importResult);

  return (
    <div className="space-y-4">
      <Card className="border-mist">
        <CardHeader className="pb-3">
          <CardTitle className="font-display text-lg">Prerequisites</CardTitle>
          <p className="font-body text-xs text-espresso/60">
            Fix any red item before uploading a statement.
          </p>
        </CardHeader>
        <CardContent>
          <div className="grid gap-2 sm:grid-cols-2">
            {prerequisites.map((item) => (
              <div
                key={item.key}
                className={`flex items-start gap-2 rounded-lg border px-3 py-2 ${prerequisiteTone(item.ok)}`}
              >
                {item.ok === true ? (
                  <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-green-600" />
                ) : item.ok === false ? (
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
                ) : (
                  <Loader2 className="mt-0.5 h-4 w-4 shrink-0 animate-spin text-espresso/40" />
                )}
                <div className="min-w-0 space-y-0.5">
                  <p className="font-body text-sm font-medium text-espresso">{item.label}</p>
                  <p className="font-body text-xs text-espresso/60">{item.hint}</p>
                  {item.ok === false && item.href && (
                    <Link
                      href={item.href}
                      className="inline-block font-body text-xs underline hover:text-terracotta"
                    >
                      Open {item.linkLabel}
                    </Link>
                  )}
                </div>
              </div>
            ))}
          </div>
        </CardContent>
      </Card>

      <Card className="border-mist">
        <CardHeader className="pb-3">
          <CardTitle className="font-display text-lg">Statement check &amp; settle</CardTitle>
          <p className="font-body text-xs text-espresso/60">
            Upload the Trans Express Invoice Details file once. We parse it, check it against our
            delivered orders and show the result below. Nothing is settled until you confirm.
          </p>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex flex-wrap items-center gap-3">
            <input
              ref={inputRef}
              id="reconciliation-statement-file"
              type="file"
              accept=".csv,.xlsx,.xls"
              aria-label="Trans Express statement file"
              className="sr-only"
              disabled={uploadDisabled}
              onChange={(event) => handleFileChange(event.target.files?.[0])}
            />
            <Button
              type="button"
              variant="outline"
              onClick={() => inputRef.current?.click()}
              disabled={uploadDisabled}
            >
              {checking ? 'Checking...' : 'Choose file'}
            </Button>
            <span className="min-w-0 truncate font-body text-xs text-espresso/60">
              {file ? file.name : 'No file chosen yet (.csv, .xlsx, .xls)'}
            </span>
            {hasCheckContent && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                aria-label="Reset comparison"
                data-testid="comparison-reset"
                onClick={resetStatement}
                disabled={checking || importing}
              >
                Check another statement
              </Button>
            )}
            {!prerequisitesReady && !prerequisitesLoading && (
              <span className="font-body text-xs text-red-600">
                Fix the prerequisite checks above to enable upload.
              </span>
            )}
          </div>

          {checking && (
            <p className="flex items-center gap-2 font-body text-sm text-espresso/70">
              <Loader2 className="h-4 w-4 animate-spin" />
              Parsing the statement and checking it against delivered orders...
            </p>
          )}

          {error && (
            <div
              role="alert"
              className="flex flex-wrap items-center gap-3 rounded-md bg-[#FCE9E8] px-3 py-2 font-body text-sm text-[#9B2226]"
            >
              <span className="min-w-0 flex-1 break-words">{error}</span>
              {file && !importing && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="border-[#9B2226]/30 bg-white text-[#9B2226] hover:bg-[#FCE9E8]"
                  onClick={handleRetryCheck}
                  disabled={checking}
                >
                  <RefreshCw className="mr-1.5 h-3.5 w-3.5" />
                  Retry check
                </Button>
              )}
            </div>
          )}

          {preview && report && !checking && (
            <div className="space-y-3 rounded-lg border border-mist bg-linen/30 p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="font-body text-sm font-medium text-espresso">
                    {preview.rowCount} parsed row{preview.rowCount === 1 ? '' : 's'} ·{' '}
                    {preview.matchableCount} with waybill/order reference
                  </p>
                  <p className="font-body text-xs text-espresso/60">
                    Statement period {report.range.from} to {report.range.to}
                    {preview.unmatchedCount > 0
                      ? ` · ${preview.unmatchedCount} row${preview.unmatchedCount === 1 ? '' : 's'} without a reference`
                      : ''}
                  </p>
                </div>
                {!importResult && canImport && (
                  <Button
                    type="button"
                    onClick={() => void handleConfirmImport()}
                    disabled={importing || preview.rowCount === 0}
                  >
                    {importing ? (
                      <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                    ) : null}
                    {importing ? 'Importing...' : 'Confirm import & settle'}
                  </Button>
                )}
              </div>
              {importResult && (
                <div
                  role="status"
                  className="rounded-md border border-green-200 bg-green-50 px-3 py-2 font-body text-sm text-green-800"
                >
                  Statement imported: {importResult.matchedCount ?? 0} matched,{' '}
                  {importResult.discrepancyCount ?? 0} discrepanc
                  {importResult.discrepancyCount === 1 ? 'y' : 'ies'},{' '}
                  {importResult.unmatchedCount ?? 0} unmatched. See the ledger to review entries.
                </div>
              )}
            </div>
          )}
        </CardContent>
      </Card>

      {report && (
        <StatementComparison
          key={`${report.filename}:${report.range.from}:${report.range.to}`}
          hideForm
          reportOverride={report}
        />
      )}

      <ImportHistory imports={imports} />
    </div>
  );
}
