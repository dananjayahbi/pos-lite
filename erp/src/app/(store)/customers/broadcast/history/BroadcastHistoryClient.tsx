'use client';

import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { ArrowLeft, AlertTriangle, PieChart, RotateCcw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Skeleton } from '@/components/ui/skeleton';
import { staffDisplayName } from '@/lib/utils/staff-name';
import { formatShortDateTime } from '@/lib/format';

interface BroadcastHistoryItem {
  id: string;
  channel: 'EMAIL' | 'SMS' | 'WHATSAPP';
  subject: string | null;
  message: string;
  sentAt: string;
  recipientCount: number;
  sentByEmail: string;
  criteria: Record<string, unknown>;
  analytics: Record<string, unknown>;
  status?: string;
}

const CHANNEL_LABEL: Record<BroadcastHistoryItem['channel'], string> = {
  EMAIL: 'Email',
  SMS: 'SMS',
  WHATSAPP: 'WhatsApp',
};

const CHANNEL_CLASS: Record<BroadcastHistoryItem['channel'], string> = {
  EMAIL: 'border border-blue-200 bg-blue-50 text-blue-700',
  SMS: 'border border-green-200 bg-green-50 text-green-700',
  WHATSAPP: 'border border-emerald-200 bg-emerald-50 text-emerald-700',
};

const CRITERIA_MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

function criteriaAmount(value: unknown): string | null {
  const amount = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(amount)) return null;
  return `Rs. ${amount.toLocaleString('en-US', { maximumFractionDigits: 2 })}`;
}

/**
 * ARGUS #1216 — turn the stored targeting blob into the rules it actually
 * describes. Handles both the current keys and the legacy `tag`/`spendMin`
 * shape written by the first WhatsApp composer.
 */
function describeBroadcastCriteria(
  criteria: Record<string, unknown>,
  channel: BroadcastHistoryItem['channel'],
): string[] {
  const parts: string[] = [];

  const tags =
    typeof criteria.tags === 'string'
      ? criteria.tags.trim()
      : typeof criteria.tag === 'string'
        ? criteria.tag.trim()
        : '';
  if (tags) parts.push(`Tags: ${tags}`);

  if (typeof criteria.gender === 'string' && criteria.gender && criteria.gender !== 'ALL') {
    const gender = criteria.gender.charAt(0) + criteria.gender.slice(1).toLowerCase();
    parts.push(`Gender: ${gender}`);
  }

  const minSpend = criteriaAmount(criteria.minSpend ?? criteria.spendMin);
  if (minSpend) parts.push(`Min spend ${minSpend}`);

  const maxSpend = criteriaAmount(criteria.maxSpend ?? criteria.spendMax);
  if (maxSpend) parts.push(`Max spend ${maxSpend}`);

  const month = Number(criteria.birthdayMonth);
  if (Number.isInteger(month) && month >= 1 && month <= 12) {
    parts.push(`Birthday ${CRITERIA_MONTHS[month - 1]}`);
  }

  if (parts.length === 0) {
    parts.push(
      channel === 'EMAIL'
        ? 'All customers with a valid email address'
        : 'All customers with a phone number',
    );
  }

  return parts;
}

function n(value: unknown, fallback = 0) {
  return typeof value === 'number' ? value : fallback;
}

export function BroadcastHistoryClient() {
  const [selected, setSelected] = useState<BroadcastHistoryItem | null>(null);
  const { data, isLoading, isError, refetch, isFetching } = useQuery<{ success: boolean; data: BroadcastHistoryItem[] }>({
    queryKey: ['broadcast-history'],
    queryFn: async () => {
      const res = await fetch('/api/broadcast/history');
      if (!res.ok) throw new Error('Failed to fetch broadcast history');
      return res.json();
    },
    // M31-03: dispatch continues after the response, so a broadcast created as
    // SENDING can still be in flight — poll while any row is not COMPLETED.
    refetchInterval: (query) => {
      const rows = query.state.data?.data ?? [];
      return rows.some((row) => row.status === 'SENDING') ? 5000 : false;
    },
  });

  const broadcasts = data?.data ?? [];

  return (
    <div className="space-y-6 p-6">
      <div className="flex items-center gap-3">
        <Button variant="ghost" size="icon" asChild>
          <Link href="/customers/broadcast">
            <ArrowLeft className="h-5 w-5" />
          </Link>
        </Button>
        <div>
          <h1 className="font-display text-2xl font-bold text-espresso">Broadcast History</h1>
          <p className="mt-1 text-sm text-sand-ink">Review recent Email and SMS sends, success rates, and failure reasons after submission.</p>
        </div>
      </div>

      {isLoading ? (
        <div className="space-y-3">
          {Array.from({ length: 5 }).map((_, index) => <Skeleton key={index} className="h-28 w-full" />)}
        </div>
      ) : isError ? (
        // ARGUS #1214: an outage must never look like a store that never sent
        // a campaign - show an explicit load failure with a retry.
        <Card className="border-mist">
          <CardContent
            role="alert"
            className="flex flex-col items-center gap-3 px-4 py-16 text-center"
          >
            <AlertTriangle className="h-8 w-8 text-red-700" />
            <div>
              <p className="font-medium text-red-800">Broadcast history could not be loaded</p>
              <p className="mt-1 text-sm text-red-800/80">
                This is a load failure - it does not mean no broadcasts were sent.
              </p>
            </div>
            <Button variant="outline" size="sm" onClick={() => void refetch()} disabled={isFetching}>
              <RotateCcw className="mr-2 h-3.5 w-3.5" />
              {isFetching ? 'Retrying…' : 'Retry'}
            </Button>
          </CardContent>
        </Card>
      ) : broadcasts.length === 0 ? (
        <Card className="border-mist">
          <CardContent className="py-16 text-center text-sand-ink">No broadcasts sent yet.</CardContent>
        </Card>
      ) : (
        <div className="space-y-4">
          {broadcasts.map((broadcast) => {
            const sent = n(broadcast.analytics.sent, broadcast.recipientCount);
            const failed = n(broadcast.analytics.failed, 0);
            const total = n(broadcast.analytics.total, broadcast.recipientCount);
            const successRate = total > 0 ? Math.round((sent / total) * 100) : 0;
            const isSending = broadcast.status === 'SENDING';

            return (
              <Card key={broadcast.id} className="border-mist">
                <CardContent className="flex flex-col gap-4 p-4 lg:flex-row lg:items-start lg:justify-between">
                  <div className="space-y-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${CHANNEL_CLASS[broadcast.channel] ?? 'border border-mist bg-linen text-sand-ink'}`}>
                        {CHANNEL_LABEL[broadcast.channel] ?? broadcast.channel}
                      </span>
                      {broadcast.subject && (
                        <p className="font-medium text-espresso">{broadcast.subject}</p>
                      )}
                    </div>
                    <p className="line-clamp-2 font-medium text-espresso">{broadcast.message}</p>
                    <p className="text-xs text-sand-ink">Sent {formatShortDateTime(broadcast.sentAt)} by {staffDisplayName(broadcast.sentByEmail)}</p>
                    <div className="flex flex-wrap gap-2 text-xs text-sand-ink">
                      <span className="rounded-full bg-pearl px-2 py-1">Recipients {broadcast.recipientCount}</span>
                      <span className="rounded-full bg-pearl px-2 py-1">Sent {sent}</span>
                      <span className="rounded-full bg-pearl px-2 py-1">Failed {failed}</span>
                      <span className="rounded-full bg-pearl px-2 py-1">Success {successRate}%</span>
                      {isSending && (
                        <span className="rounded-full bg-amber-100 px-2 py-1 font-medium text-amber-800">Sending…</span>
                      )}
                    </div>
                  </div>
                  <div className="flex gap-2">
                    <Button variant="outline" onClick={() => setSelected(broadcast)}>
                      View analytics
                    </Button>
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}

      <Dialog open={selected !== null} onOpenChange={(open) => !open && setSelected(null)}>
        <DialogContent className="sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle className="font-display text-espresso">Broadcast Analytics</DialogTitle>
          </DialogHeader>
          {selected && (() => {
            const sent = n(selected.analytics.sent, selected.recipientCount);
            const failed = n(selected.analytics.failed, 0);
            const total = n(selected.analytics.total, selected.recipientCount);
            const successRate = total > 0 ? Math.round((sent / total) * 100) : 0;
            const chart = `conic-gradient(#3A2D28 0 ${successRate}%, #D1C7BD ${successRate}% 100%)`;
            const errorList = Array.isArray(selected.analytics.errors) ? selected.analytics.errors.filter((value): value is string => typeof value === 'string') : [];
            return (
              <div className="space-y-5">
                <div className="flex flex-wrap items-center gap-2">
                  <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${CHANNEL_CLASS[selected.channel] ?? 'border border-mist bg-linen text-sand-ink'}`}>
                    {CHANNEL_LABEL[selected.channel] ?? selected.channel}
                  </span>
                  {selected.subject && (
                    <p className="font-medium text-espresso">{selected.subject}</p>
                  )}
                </div>
                <p className="text-sm text-sand-ink">{selected.message}</p>
                <div className="grid gap-4 md:grid-cols-[160px_minmax(0,1fr)]">
                  <div className="flex flex-col items-center justify-center rounded-lg border border-mist bg-pearl/40 p-4">
                    <div className="flex h-24 w-24 items-center justify-center rounded-full" style={{ background: chart }}>
                      <div className="flex h-14 w-14 items-center justify-center rounded-full bg-white text-sm font-semibold text-espresso">
                        {successRate}%
                      </div>
                    </div>
                    <div className="mt-3 flex items-center gap-2 text-xs text-sand-ink">
                      <PieChart className="h-4 w-4" /> success rate
                    </div>
                  </div>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div className="rounded-lg border border-mist p-4"><p className="text-xs uppercase tracking-[0.2em] text-sand-ink">Recipients</p><p className="mt-2 font-display text-3xl text-espresso">{selected.recipientCount}</p></div>
                    <div className="rounded-lg border border-mist p-4"><p className="text-xs uppercase tracking-[0.2em] text-sand-ink">Sent</p><p className="mt-2 font-display text-3xl text-espresso">{sent}</p></div>
                    <div className="rounded-lg border border-mist p-4"><p className="text-xs uppercase tracking-[0.2em] text-sand-ink">Failed</p><p className="mt-2 font-display text-3xl text-espresso">{failed}</p></div>
                    <div className="rounded-lg border border-mist p-4"><p className="text-xs uppercase tracking-[0.2em] text-sand-ink">Operator</p><p className="mt-2 text-sm text-espresso">{staffDisplayName(selected.sentByEmail)}</p></div>
                  </div>
                </div>

                <Card className="border-mist">
                  <CardHeader><CardTitle className="text-base text-espresso">Targeting snapshot</CardTitle></CardHeader>
                  <CardContent className="text-sm text-sand-ink">
                    <p>
                      {describeBroadcastCriteria(
                        selected.criteria ?? {},
                        selected.channel,
                      ).join(' · ')}
                    </p>
                  </CardContent>
                </Card>

                <Card className="border-mist">
                  <CardHeader><CardTitle className="text-base text-espresso">Failure sample</CardTitle></CardHeader>
                  <CardContent className="space-y-2">
                    {errorList.length === 0 ? (
                      <p className="text-sm text-sand-ink">No failures recorded in the stored analytics payload.</p>
                    ) : (
                      errorList.map((error, index) => (
                        <div key={index} className="rounded-md border border-mist bg-pearl/30 px-3 py-2 text-sm text-sand-ink">{error}</div>
                      ))
                    )}
                  </CardContent>
                </Card>
              </div>
            );
          })()}
        </DialogContent>
      </Dialog>
    </div>
  );
}