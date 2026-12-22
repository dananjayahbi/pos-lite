'use client';

import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { formatRelativeDate } from '@/lib/format';
import type { UnmatchedStatementRow } from '@/lib/services/reconciliation-import.core';
import type { DeliveryComparisonReport } from '@/lib/services/reconciliation-compare.core';
import { importStatusLabel } from './reconciliationLabels';
import { StatementComparison } from './StatementComparison';

export interface StatementImportHistoryItem {
  id: string;
  filename: string;
  status: string;
  rowCount: number;
  matchedCount: number;
  discrepancyCount: number;
  unmatchedCount: number;
  unmatched: UnmatchedStatementRow[];
  hasComparison?: boolean | undefined;
  parseError?: string | null;
  uploadedAt: string;
  completedAt?: string | null;
}

interface SavedComparisonResponse {
  id: string;
  filename: string;
  comparison: DeliveryComparisonReport | null;
}

const STORE_TIME_ZONE = 'Asia/Colombo';
const RECENT_LIMIT = 5;

/**
 * ARGUS #1266: import history printed only a relative label ("2 days ago") with
 * no clock time, so an operator could not tell when a statement was uploaded.
 * Show the absolute day-first, 24-hour Colombo timestamp; the relative label is
 * kept as a secondary hint.
 */
function formatImportTimestamp(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  const day = date.toLocaleDateString('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    timeZone: STORE_TIME_ZONE,
  });
  const time = date.toLocaleTimeString('en-GB', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
    timeZone: STORE_TIME_ZONE,
  });
  return `${day}, ${time}`;
}

function statusTone(status: string): string {
  if (status === 'COMPLETED') return 'bg-green-50 text-green-700';
  if (status === 'FAILED') return 'bg-red-50 text-red-700';
  return 'bg-amber-50 text-amber-700';
}

function SavedComparisonPanel({ importId }: { importId: string }) {
  const query = useQuery<SavedComparisonResponse>({
    queryKey: ['reconciliation-import-comparison', importId],
    staleTime: Infinity,
    queryFn: async () => {
      const res = await fetch(
        `/api/store/reconciliation/imports/${encodeURIComponent(importId)}/comparison`,
      );
      const json = (await res.json()) as {
        success?: boolean;
        data?: SavedComparisonResponse;
        error?: { message?: string };
      };
      if (!json.success || !json.data) {
        throw new Error(json.error?.message ?? 'Failed to load saved comparison');
      }
      return json.data;
    },
  });

  if (query.isLoading) {
    return (
      <p className="mt-2 font-body text-xs text-espresso/50">Loading saved comparison...</p>
    );
  }
  if (query.isError) {
    return (
      <p role="alert" className="mt-2 font-body text-xs text-[#9B2226]">
        {query.error instanceof Error
          ? query.error.message
          : 'Could not load the saved comparison.'}
      </p>
    );
  }
  const comparison = query.data?.comparison;
  if (!comparison) {
    return (
      <p className="mt-2 font-body text-xs text-espresso/50">
        No saved comparison exists for this import.
      </p>
    );
  }
  return (
    <div className="mt-3" data-testid={`saved-comparison-${importId}`}>
      <StatementComparison
        key={`${comparison.filename}:${comparison.range.from}:${comparison.range.to}`}
        hideForm
        reportOverride={comparison}
      />
    </div>
  );
}

function ImportRecord({
  item,
  highlighted = false,
}: {
  item: StatementImportHistoryItem;
  highlighted?: boolean;
}) {
  const [showReport, setShowReport] = useState(false);
  return (
    <div
      className={`rounded-lg border p-3 ${
        highlighted ? 'border-mist bg-linen/30' : 'border-mist/70 bg-white/50'
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <p className="truncate text-sm font-medium text-espresso">{item.filename}</p>
          <p className="text-xs text-espresso/50">
            {formatImportTimestamp(item.uploadedAt)}
            {formatRelativeDate(item.uploadedAt) ? (
              <span className="text-espresso/35">
                {' '}
                ({formatRelativeDate(item.uploadedAt)})
              </span>
            ) : null}
            {' · '}
            {item.rowCount} row{item.rowCount === 1 ? '' : 's'},{' '}
            {item.matchedCount} matched, {item.discrepancyCount} discrepanc
            {item.discrepancyCount === 1 ? 'y' : 'ies'}, {item.unmatchedCount}{' '}
            unmatched
          </p>
        </div>
        <span
          className={`shrink-0 rounded-full px-2 py-0.5 text-xs font-medium ${statusTone(item.status)}`}
        >
          {importStatusLabel(item.status)}
        </span>
      </div>

      {item.parseError ? (
        <p className="mt-2 text-xs text-red-600">{item.parseError}</p>
      ) : null}

      {item.hasComparison ? (
        <div className="mt-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            aria-expanded={showReport}
            data-testid={`view-saved-report-${item.id}`}
            onClick={() => setShowReport((current) => !current)}
          >
            {showReport ? 'Hide saved report' : 'View saved report'}
          </Button>
          {showReport ? <SavedComparisonPanel importId={item.id} /> : null}
        </div>
      ) : null}

    </div>
  );
}

/**
 * ARGUS #512: the reconciliation page previously offered no evidence that an
 * import had matched anything. This shows the latest import with its result
 * stats in a dedicated box, then older imports separately after a divider,
 * including unmatched rows and parse failures.
 */
export function ImportHistory({ imports }: { imports: StatementImportHistoryItem[] }) {
  const [showAllOlder, setShowAllOlder] = useState(false);
  const latest = imports[0];
  const older = imports.slice(1);
  const visibleOlder = showAllOlder ? older : older.slice(0, RECENT_LIMIT);
  const hiddenOlderCount = Math.max(older.length - RECENT_LIMIT, 0);

  return (
    <Card className="border-mist">
      <CardHeader className="flex-row items-center justify-between gap-2 space-y-0">
        <CardTitle className="font-display text-lg">Recent imports</CardTitle>
        <span className="shrink-0 text-xs text-espresso/50">
          {imports.length} import{imports.length === 1 ? '' : 's'}
        </span>
      </CardHeader>
      <CardContent className="space-y-4">
        {!latest ? (
          <p className="text-sm text-espresso/60">No statements imported yet.</p>
        ) : (
          <>
            <div className="space-y-2">
              <p className="font-body text-xs font-medium uppercase tracking-wide text-espresso/50">
                Latest import
              </p>
              <ImportRecord item={latest} highlighted />
            </div>

            {older.length > 0 && (
              <>
                <div className="flex items-center gap-3 pt-1">
                  <span className="h-px flex-1 bg-mist" />
                  <p className="shrink-0 font-body text-xs font-medium uppercase tracking-wide text-espresso/50">
                    Older imports ({older.length})
                  </p>
                  <span className="h-px flex-1 bg-mist" />
                </div>
                <div className="space-y-2">
                  {visibleOlder.map((item) => (
                    <ImportRecord key={item.id} item={item} />
                  ))}
                </div>
                {hiddenOlderCount > 0 && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => setShowAllOlder((current) => !current)}
                  >
                    {showAllOlder
                      ? 'Show fewer older imports'
                      : `Show all ${older.length} older imports`}
                  </Button>
                )}
              </>
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}
