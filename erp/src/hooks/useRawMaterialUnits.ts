'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

export interface RawMaterialUnitItem {
  id: string;
  key: string;
  name: string;
  shortLabel: string;
  allowDecimal: boolean;
  isActive: boolean;
  usageCount: number;
  productVariantCount: number;
  archivedUsageCount: number;
  isBuiltIn: boolean;
}

interface RawMaterialUnitListResponse {
  success: boolean;
  data: RawMaterialUnitItem[];
}

async function parseJson(res: Response) {
  const json = await res.json().catch(() => null);
  if (!res.ok) {
    throw new Error(json?.error?.message ?? 'Request failed');
  }
  return json;
}

export function useRawMaterialUnits() {
  return useQuery<RawMaterialUnitListResponse>({
    queryKey: ['raw-material-units'],
    queryFn: async () => {
      const res = await fetch('/api/store/units', { cache: 'no-store' });
      return parseJson(res);
    },
    staleTime: 30_000,
  });
}

export function useCreateRawMaterialUnit() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: { name: string; shortLabel?: string; allowDecimal?: boolean }) => {
      const res = await fetch('/api/store/units', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(input),
      });
      return parseJson(res);
    },
    onSuccess: (json: { data?: RawMaterialUnitItem }) => {
      const created = json?.data;
      if (created) {
        queryClient.setQueryData<RawMaterialUnitListResponse>(
          ['raw-material-units'],
          (current) => {
            const existing = current?.data ?? [];
            if (existing.some((unit) => unit.key === created.key)) return current;
            return { success: true, data: [...existing, created] };
          },
        );
      }
      // Keep the freshly-created unit in cache so the form can select it
      // immediately; mark stale instead of refetching over the optimistic
      // list (which can briefly return the old list without the new row).
      queryClient.invalidateQueries({
        queryKey: ['raw-material-units'],
        refetchType: 'none',
      });
    },
  });
}

export function useUpdateRawMaterialUnit() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({
      id,
      ...patch
    }: {
      id: string;
      name?: string;
      shortLabel?: string | null;
      allowDecimal?: boolean;
      isActive?: boolean;
    }) => {
      const res = await fetch(`/api/store/units/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      });
      return parseJson(res);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['raw-material-units'] });
      queryClient.invalidateQueries({ queryKey: ['raw-materials'] });
    },
  });
}

export function useDeleteRawMaterialUnit() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      const res = await fetch(`/api/store/units/${id}`, {
        method: 'DELETE',
      });
      return parseJson(res);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['raw-material-units'] });
    },
  });
}
