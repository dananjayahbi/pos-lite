'use client';

import { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { formatRupee } from '@/lib/format';
import { useCartStore } from '@/stores/cartStore';
import { clearCartSnapshotsForShift } from '@/lib/idb-store';
import {
  CASH_COUNT_CONFIRMATION_THRESHOLD,
  cashCountNeedsConfirmation,
} from '@/lib/shifts/cash-count-confirmation';

interface ShiftCloseModalProps {
  shiftId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** If provided, called instead of redirecting to the shift report page */
  onSuccess?: () => void;
}

interface ShiftSummary {
  openingFloat: number;
  expectedCash: number;
}

function toNumber(value: unknown): number {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value;
  }

  if (typeof value === 'string') {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : 0;
  }

  return 0;
}

export function ShiftCloseModal({
  shiftId,
  open,
  onOpenChange,
  onSuccess,
}: ShiftCloseModalProps) {
  const router = useRouter();
  const [closingCash, setClosingCash] = useState('');
  const [notes, setNotes] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [summary, setSummary] = useState<ShiftSummary | null>(null);
  const [summaryLoading, setSummaryLoading] = useState(false);
  const [heldSalesCount, setHeldSalesCount] = useState(0);
  // ARGUS #1137: a large counted/expected gap must be acknowledged once before
  // the shift closes.
  const [pendingConfirm, setPendingConfirm] = useState(false);

  useEffect(() => {
    if (!open) return;

    setClosingCash('');
    setNotes('');
    setError('');
    setSummary(null);
    setHeldSalesCount(0);
    setPendingConfirm(false);

    async function fetchSummary() {
      setSummaryLoading(true);
      try {
        const res = await fetch(`/api/store/shifts/${shiftId}`);
        if (res.ok) {
          const json = await res.json();
          const data = json.data;
          const openingFloat = toNumber(data.openingFloat);
          const expectedCash = toNumber(data.expectedCash);
          setSummary({ openingFloat, expectedCash });
        }
      } catch {
        // Non-critical — summary is a convenience preview
      } finally {
        setSummaryLoading(false);
      }

      try {
        const res2 = await fetch(
          `/api/store/sales?shiftId=${shiftId}&status=OPEN&limit=1`,
        );
        if (res2.ok) {
          const json2 = await res2.json();
          setHeldSalesCount((json2.meta?.total as number) ?? 0);
        }
      } catch {
        // Non-critical
      }
    }

    fetchSummary();
  }, [open, shiftId]);

  const closingValue = parseFloat(closingCash);
  const discrepancy =
    summary && !isNaN(closingValue)
      ? closingValue - summary.expectedCash
      : null;

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError('');

    const raw = closingCash.trim();
    if (!raw) {
      setError('Enter the counted cash (0.00 if the drawer is empty).');
      return;
    }
    const value = Number(raw);
    if (!Number.isFinite(value) || value < 0) {
      setError('Closing cash count must be a non-negative amount.');
      return;
    }

    // ARGUS #1137: confirm a large discrepancy once, locally, before posting.
    // The server repeats the check, so a stale summary still cannot bypass it.
    if (
      summary &&
      cashCountNeedsConfirmation(value - summary.expectedCash) &&
      !pendingConfirm
    ) {
      setPendingConfirm(true);
      setError('');
      return;
    }

    setLoading(true);
    try {
      const body: Record<string, unknown> = {
        closingCashCount: value,
        ...(pendingConfirm ? { confirmDiscrepancy: true } : {}),
      };
      if (notes.trim()) {
        body.notes = notes.trim();
      }

      const res = await fetch(`/api/store/shifts/${shiftId}/close`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });

      if (!res.ok) {
        const data = await res.json().catch(() => null);
        if (data?.error?.code === 'CASH_COUNT_CONFIRMATION_REQUIRED') {
          setPendingConfirm(true);
        }
        setError(
          data?.error?.message ?? `Failed to close shift (${res.status})`,
        );
        return;
      }

      toast.success('Shift closed successfully');
      // ARGUS #66: the closed shift owns the active cart. Drop it so the next
      // cashier/shift cannot inherit an unposted cart.
      useCartStore.getState().clearCart();
      void clearCartSnapshotsForShift(shiftId).catch(() => {});
      if (onSuccess) {
        onSuccess();
      } else {
        onOpenChange(false);
        router.push(`/pos/shift-report?shiftId=${shiftId}`);
        router.refresh();
      }
    } catch {
      setError('Network error. Please try again.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="font-display">
            Close Shift &amp; Reconcile
          </DialogTitle>
          <DialogDescription className="font-body text-sm text-espresso/60">
            Count the cash in your till and enter the total below.
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="space-y-4 mt-2">
          {heldSalesCount > 0 && (
            <div className="rounded-lg bg-amber-50 border border-amber-200 p-3 text-sm font-body text-amber-800">
              You have {heldSalesCount} held sale{heldSalesCount !== 1 ? 's' : ''}{' '}
              that will be cancelled when you close this shift. To avoid losing
              them, retrieve and complete or discard them before closing.
            </div>
          )}

          <div>
            <Label htmlFor="closing-cash" className="font-body">
              Closing Cash Count
            </Label>
            <div className="flex items-center gap-2 mt-1.5">
              <span className="text-sm font-body text-espresso/60">Rs.</span>
              <Input
                id="closing-cash"
                type="number"
                inputMode="decimal"
                step="0.01"
                min="0"
                required
                aria-invalid={error ? true : undefined}
                value={closingCash}
                onChange={(e) => {
                  setClosingCash(e.target.value);
                  // Editing the count invalidates a previous confirmation.
                  setPendingConfirm(false);
                }}
                placeholder="0.00"
                disabled={loading}
                autoFocus
              />
            </div>
          </div>

          {/* Live preview */}
          {summaryLoading && (
            <p className="text-xs text-mist-ink font-body">
              Loading shift summary…
            </p>
          )}
          {summary && (
            <div className="rounded-lg bg-linen p-3 space-y-1 text-sm font-body">
              <div className="flex justify-between">
                <span className="text-espresso/70">Opening float</span>
                <span className="text-espresso font-mono">
                  {formatRupee(summary.openingFloat)}
                </span>
              </div>
              {summary.expectedCash !== summary.openingFloat && (
                <div className="flex justify-between">
                  <span className="text-espresso/70">Cash sales / adjustments</span>
                  <span className="text-espresso font-mono">
                    {summary.expectedCash - summary.openingFloat >= 0 ? '+' : ''}
                    {formatRupee(summary.expectedCash - summary.openingFloat)}
                  </span>
                </div>
              )}
              <div className="flex justify-between border-t border-mist/40 pt-1 mt-1">
                <span className="text-espresso/70">Expected cash</span>
                <span className="text-espresso font-mono font-semibold">
                  {formatRupee(summary.expectedCash)}
                </span>
              </div>
              {discrepancy !== null && (
                <div className="flex justify-between">
                  <span className="text-espresso/70">Discrepancy</span>
                  <span
                    className={`font-mono ${
                      discrepancy === 0
                        ? 'text-espresso'
                        : discrepancy > 0
                          ? 'text-green-600'
                          : 'text-red-500'
                    }`}
                  >
                    {discrepancy >= 0 ? '+' : '-'}
                    {formatRupee(Math.abs(discrepancy))}
                  </span>
                </div>
              )}
            </div>
          )}
          {pendingConfirm && (
            <div
              role="alert"
              className="rounded-lg border border-amber-300 bg-amber-50 p-3 font-body text-sm text-amber-900"
            >
              The counted cash differs from the expected drawer total by more
              than Rs. {formatRupee(CASH_COUNT_CONFIRMATION_THRESHOLD)}. Check the
              amount, then press “Confirm &amp; Close Shift” to record it anyway.
            </div>
          )}

          <div>
            <Label htmlFor="shift-notes" className="font-body">
              Notes{' '}
              <span className="text-mist-ink text-xs font-normal">(optional)</span>
            </Label>
            <textarea
              id="shift-notes"
              value={notes}
              onChange={(e) => setNotes(e.target.value.slice(0, 500))}
              rows={3}
              maxLength={500}
              className="mt-1.5 w-full rounded-lg border border-mist px-3 py-2 text-sm font-body bg-white text-espresso placeholder:text-mist-ink focus:border-sand focus:outline-none focus:ring-1 focus:ring-sand transition-colors resize-none"
              placeholder="Any notes about this shift…"
              disabled={loading}
            />
            <p className="text-xs text-mist-ink font-body mt-1 text-right">
              {notes.length}/500
            </p>
          </div>

          <Button
            type="submit"
            disabled={loading}
            className="w-full bg-espresso text-pearl hover:bg-espresso/90"
          >
            {loading
              ? 'Closing…'
              : pendingConfirm
                ? 'Confirm & Close Shift'
                : 'Close Shift & Reconcile'}
          </Button>

          {error && (
            <p className="text-sm text-red-500 font-body">{error}</p>
          )}
        </form>
      </DialogContent>
    </Dialog>
  );
}
