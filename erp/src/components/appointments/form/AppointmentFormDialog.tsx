'use client';

import { useEffect, useState } from 'react';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { AppointmentForm } from './AppointmentForm';
import {
  useAppointment,
  useCreateAppointment,
  useUpdateAppointment,
} from '@/hooks/appointments';

interface AppointmentFormDialogProps {
  open: boolean;
  onClose: () => void;
  editingId?: string | null;
  defaultDate?: Date | null;
  initialData?: Record<string, unknown> | undefined;
}

/**
 * ARGUS #1140: editing/rescheduling reuses the create form. When only an id is
 * supplied, the booking is loaded and mapped into the form so every field
 * (title, customer, service, staff, start/end, price, deposit, notes) can be
 * changed and saved through PATCH /api/store/appointments/[id].
 */
function toFormData(appointment: Record<string, unknown>): Record<string, unknown> {
  return {
    title: appointment.title ?? '',
    startTime: appointment.startTime,
    endTime: appointment.endTime,
    customerId: appointment.customerId ?? null,
    walkInName: appointment.walkInName ?? '',
    walkInPhone: appointment.walkInPhone ?? '',
    serviceId: appointment.serviceId ?? null,
    staffId: appointment.staffId ?? null,
    durationMins: Number(appointment.durationMins ?? 30),
    price: Number(appointment.price ?? 0),
    depositAmount: Number(appointment.depositAmount ?? 0),
    notes: appointment.notes ?? '',
    customerNotes: appointment.customerNotes ?? '',
  };
}

export function AppointmentFormDialog({ open, onClose, editingId, defaultDate, initialData }: AppointmentFormDialogProps) {
  const createMutation = useCreateAppointment();
  const updateMutation = useUpdateAppointment();
  // ARGUS #1141: a rejected save must say why instead of leaving the dialog
  // frozen (a blank title used to fail server validation with no feedback).
  const [error, setError] = useState<string | null>(null);

  const editing = Boolean(editingId);
  const {
    data: editingAppointment,
    isLoading: isLoadingEditing,
    isError: editingFailed,
    refetch: retryEditing,
  } = useAppointment(editing && !initialData ? (editingId as string) : null);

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
  const loadedInitialData =
    initialData ??
    (editingAppointment
      ? toFormData(editingAppointment as Record<string, unknown>)
      : undefined);
  const ready = !editing || Boolean(loadedInitialData);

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
        {isLoadingEditing ? (
          <p className="py-6 text-center text-sm text-espresso/60">Loading appointment...</p>
        ) : null}
        {editingFailed ? (
          <div className="space-y-3 py-6 text-center text-sm text-espresso/60">
            <p>Appointment could not be loaded.</p>
            <button
              type="button"
              className="text-sm font-medium text-espresso underline"
              onClick={() => { void retryEditing(); }}
            >
              Retry
            </button>
          </div>
        ) : null}
        {ready ? (
          <AppointmentForm
            key={editingId ?? 'new'}
            initialData={loadedInitialData}
            defaultStartDate={defaultDate}
            onSubmit={handleSubmit}
            onCancel={onClose}
            isSubmitting={isSubmitting}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
