'use client';

import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { Input } from '@/components/ui/input';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';

export type RecoveryActionKind =
  | 'FOLLOW_UP_CALL'
  | 'RESCHEDULED'
  | 'REDELIVERED'
  | 'CANCELLED'
  | 'MARK_FAILED'
  | 'MARK_RETURNED';

interface RecoveryActionDialogProps {
  open: boolean;
  kind: RecoveryActionKind;
  onOpenChange: (open: boolean) => void;
  onSubmit: (values: {
    notes?: string | undefined;
    reason?: string | undefined;
    waybillMode?: string;
    manualWaybillId?: string | undefined;
  }) => void;
  isSubmitting: boolean;
  /** Whether to expose manual waybill capture (redelivery only). */
  withWaybill?: boolean;
}

const KIND_TITLE: Record<RecoveryActionKind, string> = {
  FOLLOW_UP_CALL: 'Log Follow-up Call',
  RESCHEDULED: 'Reschedule Delivery',
  REDELIVERED: 'Redeliver Delivery',
  CANCELLED: 'Permanently Cancel Delivery',
  MARK_FAILED: 'Mark Delivery as Failed',
  MARK_RETURNED: 'Mark Delivery as Returned',
};

const KIND_DESCRIPTION: Record<RecoveryActionKind, string> = {
  FOLLOW_UP_CALL: 'Record a follow-up call with the recipient. Use the failure reason above as context.',
  RESCHEDULED: 'Record a reschedule request in the recovery history.',
  REDELIVERED: 'Create a new courier shipment and re-push this failed delivery.',
  CANCELLED: 'Permanently cancel this delivery. Inventory and packaging will be reversed.',
  MARK_FAILED: 'Move this active courier parcel into Failed Deliveries & Recovery.',
  MARK_RETURNED: 'Mark this parcel as returned and clear its pending COD receivable.',
};

const NEEDS_REASON: readonly RecoveryActionKind[] = ['CANCELLED', 'MARK_FAILED', 'MARK_RETURNED'];

export function RecoveryActionDialog({
  open,
  kind,
  onOpenChange,
  onSubmit,
  isSubmitting,
  withWaybill,
}: RecoveryActionDialogProps) {
  const [notes, setNotes] = useState('');
  const [reason, setReason] = useState('');
  const [manualWaybillId, setManualWaybillId] = useState('');

  function reset() {
    setNotes('');
    setReason('');
    setManualWaybillId('');
  }

  function handleSubmit() {
    onSubmit({
      notes: notes.trim() || undefined,
      reason: reason.trim() || undefined,
      waybillMode: manualWaybillId.trim() ? 'MANUAL' : 'AUTO',
      manualWaybillId: manualWaybillId.trim() || undefined,
    });
    reset();
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) reset();
        onOpenChange(next);
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{KIND_TITLE[kind]}</DialogTitle>
          <DialogDescription>{KIND_DESCRIPTION[kind]}</DialogDescription>
        </DialogHeader>

        <div className="space-y-4 pt-2">
          {withWaybill && (
            <div className="space-y-1.5">
              <label className="text-sm font-medium text-espresso">
                Manual Waybill Id <span className="font-normal text-espresso/50">(optional)</span>
              </label>
              <Input
                value={manualWaybillId}
                onChange={(e) => setManualWaybillId(e.target.value)}
                placeholder="Leave blank for auto waybill"
              />
            </div>
          )}

          {NEEDS_REASON.includes(kind) ? (
            <div className="space-y-1.5">
              <label className="text-sm font-medium text-espresso">
                {kind === 'CANCELLED' ? 'Cancel reason' : 'Reason'}
              </label>
              <Textarea
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder={
                  kind === 'CANCELLED'
                    ? 'Reason for permanent cancel'
                    : kind === 'MARK_FAILED'
                      ? 'Why is this delivery failed?'
                      : 'Why was this parcel returned?'
                }
                rows={2}
              />
            </div>
          ) : (
            <div className="space-y-1.5">
              <label className="text-sm font-medium text-espresso">Notes</label>
              <Textarea
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Optional notes for this recovery action"
                rows={3}
              />
            </div>
          )}
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button onClick={handleSubmit} disabled={isSubmitting}>
            {isSubmitting ? 'Saving...' : 'Confirm'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
