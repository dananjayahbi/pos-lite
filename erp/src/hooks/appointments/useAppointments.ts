import { useQuery } from '@tanstack/react-query';
import type { AppointmentStatus } from '@/generated/prisma/client';
import { describeApiFailure, readJsonBody } from '@/lib/api/safe-response';

interface AppointmentFilters {
  status?: AppointmentStatus | 'OVERDUE';
  staffId?: string;
  serviceId?: string;
  customerId?: string;
  dateFrom?: string;
  dateTo?: string;
  page?: number;
  limit?: number;
}

interface AppointmentListResult {
  appointments: unknown[];
  total: number;
  page: number;
  limit: number;
}

export const APPOINTMENTS_LOAD_FALLBACK = 'Appointments could not be loaded';

export function useAppointments(filters: AppointmentFilters = {}) {
  const params = new URLSearchParams();
  Object.entries(filters).forEach(([key, value]) => {
    if (value !== undefined && value !== null) params.set(key, String(value));
  });

  return useQuery({
    queryKey: ['appointments', filters],
    queryFn: async (): Promise<AppointmentListResult> => {
      const res = await fetch(`/api/store/appointments?${params}`);
      // ARGUS #1142: read the body without throwing so an HTML 403/404 surfaces
      // as a human load error, never as an empty appointment book.
      const parsed = await readJsonBody<{
        success: boolean;
        data: AppointmentListResult;
        error?: { message?: string };
      }>(res);
      if (!res.ok || !parsed.ok || !parsed.value?.success) {
        throw new Error(
          describeApiFailure({
            ok: res.ok,
            status: res.status,
            body: parsed.ok ? parsed.value : null,
            fallback: APPOINTMENTS_LOAD_FALLBACK,
          }),
        );
      }
      return parsed.value.data;
    },
    staleTime: 30_000,
  });
}
