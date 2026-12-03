'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';

/**
 * ARGUS #1199 - the API returns per-field validation issues (zod `path` or the
 * activation guard's `field`). Keep them on the error so the form can render
 * inline messages instead of only a generic toast.
 */
export class CourierSettingsSaveError extends Error {
  readonly fieldErrors: Record<string, string>;

  constructor(message: string, fieldErrors: Record<string, string>) {
    super(message);
    this.name = 'CourierSettingsSaveError';
    this.fieldErrors = fieldErrors;
  }
}

function fieldErrorsFrom(details: unknown): Record<string, string> {
  if (!Array.isArray(details)) return {};
  const errors: Record<string, string> = {};
  for (const issue of details) {
    if (!issue || typeof issue !== 'object') continue;
    const record = issue as { path?: unknown; field?: unknown; message?: unknown };
    const path = Array.isArray(record.path) ? record.path.map(String).join('.') : '';
    const key = path || (typeof record.field === 'string' ? record.field : '');
    const message = typeof record.message === 'string' ? record.message : '';
    if (key && message && !(key in errors)) errors[key] = message;
  }
  return errors;
}

export function useCourierSettings() {
  const queryClient = useQueryClient();

  const query = useQuery({
    queryKey: ['courier-settings'],
    queryFn: async () => {
      const res = await fetch('/api/store/delivery/settings');
      const json = await res.json();
      if (!json.success) throw new Error(json.error?.message ?? 'Failed to fetch courier settings');
      return json.data;
    },
    staleTime: 60_000,
  });

  const save = useMutation({
    mutationFn: async (data: Record<string, unknown>) => {
      const res = await fetch('/api/store/delivery/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data),
      });
      const json = await res.json();
      if (!json.success) {
        const fieldErrors = fieldErrorsFrom(json.error?.details);
        if (Object.keys(fieldErrors).length > 0) {
          throw new CourierSettingsSaveError(
            json.error?.message ?? 'Failed to save courier settings',
            fieldErrors,
          );
        }
        throw new Error(json.error?.message ?? 'Failed to save courier settings');
      }
      return json.data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['courier-settings'] });
      toast.success('Courier settings saved');
    },
    onError: (error: Error) => {
      // Field errors are rendered inline; only show a toast when there is no
      // field to attach the message to.
      if (error instanceof CourierSettingsSaveError && Object.keys(error.fieldErrors).length > 0) {
        return;
      }
      toast.error(error.message);
    },
  });

  return {
    data: query.data,
    isLoading: query.isLoading,
    isError: query.isError,
    isFetching: query.isFetching,
    refetch: query.refetch,
    save,
  };
}
