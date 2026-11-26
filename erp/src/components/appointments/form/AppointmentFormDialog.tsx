'use client';

import { useEffect, useState } from 'react';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { AppointmentForm } from './AppointmentForm';
import { useCreateAppointment, useUpdateAppointment } from '@/hooks/appointments';

interface AppointmentFormDialogProps {
  open: boolean;
  onClose: () => void;
  editingId?: string | null;
  defaultDate?: Date | null;
  initialData?: Record<string, unknown> | undefined;
}

export function AppointmentFormDialog({ open, onClose, editingId, defaultDate, initialData }: AppointmentFormDialogProps) {
  const createMutation = useCreateAppointment();
  const updateMutation = useUpdateAppointment();
  // ARGUS #1141: a rejected save must say why instead of leaving the dialog
  // frozen (a blank title used to fail server validation with no feedback).
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open) setError(null);
  }, [open]);

  const handleSubmit = async (data: Record<string, unknown>) => {
    setError(null);
    try {
      if (editingId) {
        await updateMutation.mutateAsync({ id: editingId, data });
      } else {
        await createMutation.mutateAsync(data);
      }
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'The appointment could not be saved');
    }
  };

  const isSubmitting = createMutation.isPending || updateMutation.isPending;

  return (
    <Dialog open={open} onOpenChange={(v) => { if (!v) onClose(); }}>
      <DialogContent className="max-w-lg max-h-[90vh] overflow-auto">
        <DialogHeader>
          <DialogTitle>{editingId ? 'Edit Appointment' : 'New Appointment'}</DialogTitle>
        </DialogHeader>
        {error ? (
          <p role="alert" className="rounded border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
            {error}
          </p>
        ) : null}
        <AppointmentForm
          initialData={(initialData ?? {}) as Partial<Record<string, unknown>>}
          defaultStartDate={defaultDate}
          onSubmit={handleSubmit}
          onCancel={onClose}
          isSubmitting={isSubmitting}
        />
      </DialogContent>
    </Dialog>
  );
}
