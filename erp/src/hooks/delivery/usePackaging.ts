'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';

import type { PackagingHistoryRow } from '@/lib/packaging/packagingHistory.core';

export interface PackagingCategoryItem {
  id: string;
  key: string;
  name: string;
  isActive: boolean;
  usageCount: number;
}

async function readJson(res: Response) {
  const json = await res.json().catch(() => null);
  if (!json?.success) {
    throw new Error(json?.error?.message ?? 'Request failed');
  }
  return json.data;
}

export function usePackaging() {
  const queryClient = useQueryClient();

  const query = useQuery({
    queryKey: ['packaging'],
    queryFn: async () => {
      const res = await fetch('/api/store/packaging');
      return readJson(res);
    },
    staleTime: 30_000,
  });

  const create = useMutation({
    mutationFn: async (data: Record<string, unknown>) => {
      const res = await fetch('/api/store/packaging', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data),
      });
      return readJson(res);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['packaging'] });
      queryClient.invalidateQueries({ queryKey: ['packaging-categories'] });
      toast.success('Packaging item created');
    },
    onError: (error: Error) => {
      toast.error(error.message);
    },
  });

  const update = useMutation({
    mutationFn: async ({ id, ...data }: { id: string } & Record<string, unknown>) => {
      const res = await fetch(`/api/store/packaging/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data),
      });
      return readJson(res);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['packaging'] });
      queryClient.invalidateQueries({ queryKey: ['packaging-categories'] });
      toast.success('Packaging item updated');
    },
    onError: (error: Error) => {
      toast.error(error.message);
    },
  });

  const remove = useMutation({
    mutationFn: async (id: string) => {
      const res = await fetch(`/api/store/packaging/${id}`, { method: 'DELETE' });
      return readJson(res);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['packaging'] });
      queryClient.invalidateQueries({ queryKey: ['packaging-categories'] });
      toast.success('Packaging item deleted');
    },
    onError: (error: Error) => {
      toast.error(error.message);
    },
  });

  const adjust = useMutation({
    mutationFn: async ({ id, delta, note }: { id: string; delta: number; note?: string }) => {
      const res = await fetch(`/api/store/packaging/${id}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ delta, ...(note ? { note } : {}) }),
      });
      return readJson(res);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['packaging'] });
      toast.success('Stock adjusted');
    },
    onError: (error: Error) => {
      toast.error(error.message);
    },
  });

  return {
    data: query.data as PackagingItemRow[] | undefined,
    isLoading: query.isLoading,
    isError: query.isError,
    error: query.error,
    isFetching: query.isFetching,
    refetch: query.refetch,
    create,
    update,
    remove,
    adjust,
  };
}

export interface PackagingItemRow {
  id: string;
  name: string;
  category: string;
  categoryName?: string;
  sku?: string | null;
  unit: string;
  unitName?: string | undefined;
  unitShortLabel?: string | undefined;
  quantityOnHand: number;
  lowStockThreshold: number;
  autoDeduct: boolean;
  consumptionPerParcel?: number | string | null;
}

export interface PackagingHistoryPage {
  rows: PackagingHistoryRow[];
  total: number;
  page: number;
  pageSize: number;
}

/** ARGUS #281: paginated consumption ledger, optionally scoped to one item. */
export function usePackagingHistory(input: {
  page: number;
  pageSize?: number;
  itemId?: string | undefined;
  enabled?: boolean;
}) {
  return useQuery<PackagingHistoryPage>({
    queryKey: ['packaging-history', input.page, input.pageSize ?? 25, input.itemId ?? null],
    queryFn: async () => {
      const params = new URLSearchParams({ page: String(input.page) });
      if (input.pageSize) params.set('pageSize', String(input.pageSize));
      if (input.itemId) params.set('itemId', input.itemId);
      const res = await fetch(`/api/store/packaging/history?${params.toString()}`);
      const json = await res.json().catch(() => null);
      if (!json?.success) {
        throw new Error(json?.error?.message ?? 'Failed to load packaging history');
      }
      return json.data as PackagingHistoryPage;
    },
    staleTime: 15_000,
    ...(input.enabled === false ? { enabled: false } : {}),
  });
}

/** ARGUS #283: packaging items selectable on the dispatch sheet. */
export interface PackagingDispatchOption {
  id: string;
  name: string;
  unit: string;
  unitName?: string | undefined;
  unitShortLabel?: string | undefined;
  quantityOnHand: number;
  autoDeduct: boolean;
  consumptionPerParcel: string | null;
}

export function usePackagingDispatchOptions(enabled = true) {
  return useQuery<PackagingDispatchOption[]>({
    queryKey: ['packaging', 'dispatch-options'],
    queryFn: async () => {
      const res = await fetch('/api/store/deliveries/packaging-options');
      return readJson(res);
    },
    staleTime: 30_000,
    enabled,
  });
}

export function usePackagingCategories() {
  return useQuery<PackagingCategoryItem[]>({
    queryKey: ['packaging-categories'],
    queryFn: async () => {
      const res = await fetch('/api/store/packaging-categories');
      return readJson(res);
    },
    staleTime: 30_000,
  });
}

export function useCreatePackagingCategory() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (name: string) => {
      const res = await fetch('/api/store/packaging-categories', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name }),
      });
      return readJson(res);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['packaging-categories'] });
    },
  });
}

export function useUpdatePackagingCategory() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, ...patch }: { id: string; name?: string; isActive?: boolean }) => {
      const res = await fetch(`/api/store/packaging-categories/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      });
      return readJson(res);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['packaging-categories'] });
      queryClient.invalidateQueries({ queryKey: ['packaging'] });
    },
  });
}

export function useDeletePackagingCategory() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      const res = await fetch(`/api/store/packaging-categories/${id}`, { method: 'DELETE' });
      return readJson(res);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['packaging-categories'] });
      queryClient.invalidateQueries({ queryKey: ['packaging'] });
    },
  });
}
