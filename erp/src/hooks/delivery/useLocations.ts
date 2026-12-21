'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';

export interface DeliveryLocationCity {
  /** Trans Express city id; null when the curated fallback list is used. */
  id: number | null;
  name: string;
  /** District the city belongs to in the Trans Express hierarchy. */
  districtId?: number | null;
  districtName?: string | null;
}

export interface DeliveryLocations {
  provinces: Array<{ id: number; text: string }>;
  districts: Array<{ id: number; text: string }>;
  cities: DeliveryLocationCity[];
  syncedAt: string | null;
  source: 'TRANSEXPRESS' | 'FALLBACK';
}

export function useLocations(options: { enabled?: boolean } = {}) {
  const queryClient = useQueryClient();

  const query = useQuery<DeliveryLocations>({
    queryKey: ['locations'],
    queryFn: async () => {
      const res = await fetch('/api/store/delivery/locations');
      const json = await res.json();
      if (!json.success) throw new Error(json.error?.message ?? 'Failed to fetch locations');
      return json.data;
    },
    enabled: options.enabled ?? true,
    staleTime: 5 * 60 * 1000,
  });

  const sync = useMutation({
    mutationFn: async () => {
      const res = await fetch('/api/store/delivery/locations', { method: 'POST' });
      const json = await res.json();
      if (!json.success) throw new Error(json.error?.message ?? 'Failed to sync locations');
      return json.data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['locations'] });
      toast.success('Locations synced');
    },
    onError: (error: Error) => {
      toast.error(error.message);
    },
  });

  return {
    data: query.data,
    isLoading: query.isLoading,
    isError: query.isError,
    error: query.error,
    isFetching: query.isFetching,
    refetch: query.refetch,
    sync,
  };
}
