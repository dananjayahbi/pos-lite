'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import {
  describeImportResult,
  summarizeStatementImport,
  type StatementImportCounts,
} from '@/lib/services/reconciliation-import.core';

export interface ReconciliationFilters {
  status?: string | undefined;
  /** Comma-separated statuses for the Ledger "Needs attention" filter. */
  statuses?: string | undefined;
  category?: string | undefined;
  search?: string | undefined;
  page?: number | undefined;
  limit?: number | undefined;
}

export function useReconciliation(filters: ReconciliationFilters = {}) {
  const queryClient = useQueryClient();
  const params = new URLSearchParams();
  if (filters.status) params.set('status', filters.status);
  if (filters.statuses) params.set('statuses', filters.statuses);
  if (filters.category) params.set('category', filters.category);
  if (filters.search) params.set('search', filters.search);
  if (filters.page) params.set('page', String(filters.page));
  if (filters.limit) params.set('limit', String(filters.limit));
  const queryString = params.toString();

  const query = useQuery({
    queryKey: ['reconciliation', filters],
    queryFn: async () => {
      const res = await fetch(`/api/store/reconciliation${queryString ? `?${queryString}` : ''}`);
      const json = await res.json();
      if (!json.success) throw new Error(json.error?.message ?? 'Failed to fetch reconciliation');
      return json.data;
    },
    staleTime: 30_000,
  });

  const importCsv = useMutation({
    mutationFn: async (file: File) => {
      const form = new FormData();
      form.append('file', file);
      const res = await fetch('/api/store/reconciliation/import', {
        method: 'POST',
        body: form,
      });
      const json = await res.json();
      if (!json.success) throw new Error(json.error?.message ?? 'Failed to import statement');
      return json.data;
    },
    onSuccess: (data: unknown) => {
      queryClient.invalidateQueries({ queryKey: ['reconciliation'] });
      // ARGUS #512: report what actually happened instead of a blanket
      // "imported" toast. A zero-match statement must say so.
      const counts = data as Partial<StatementImportCounts> | null;
      if (counts && typeof counts.rowCount === 'number') {
        toast.success(describeImportResult(summarizeStatementImport(counts as StatementImportCounts)));
      } else {
        toast.success('Remittance statement imported');
      }
    },
    onError: (error: Error) => {
      toast.error(error.message);
    },
  });

  const compareStatement = useMutation({
    mutationFn: async (input: { file: File; from: string; to: string; autoRange?: boolean }) => {
      const form = new FormData();
      form.append('file', input.file);
      form.append('from', input.from);
      form.append('to', input.to);
      if (input.autoRange) form.append('autoRange', '1');
      const res = await fetch('/api/store/reconciliation/compare', {
        method: 'POST',
        body: form,
      });
      const json = await res.json();
      if (!json.success) throw new Error(json.error?.message ?? 'Failed to compare statement');
      return json.data;
    },
    onError: (error: Error) => {
      toast.error(error.message);
    },
  });

  const openDispute = useMutation({
    mutationFn: async (input: { ledgerEntryId: string; reason: string; disputedAmount: number }) => {
      const res = await fetch('/api/store/reconciliation/disputes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(input),
      });
      const json = await res.json();
      if (!json.success) throw new Error(json.error?.message ?? 'Failed to open dispute');
      return json.data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['reconciliation'] });
      toast.success('Dispute opened');
    },
    onError: (error: Error) => {
      toast.error(error.message);
    },
  });

  const updateDispute = useMutation({
    mutationFn: async (input: { disputeId: string; status: string; resolutionNote?: string }) => {
      const res = await fetch(`/api/store/reconciliation/disputes/${input.disputeId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: input.status, resolutionNote: input.resolutionNote }),
      });
      const json = await res.json();
      if (!json.success) throw new Error(json.error?.message ?? 'Failed to update dispute');
      return json.data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['reconciliation'] });
      toast.success('Dispute updated');
    },
    onError: (error: Error) => {
      toast.error(error.message);
    },
  });

  const previewCsv = useMutation({
    mutationFn: async (file: File) => {
      const form = new FormData();
      form.append('file', file);
      form.append('dryRun', '1');
      const res = await fetch('/api/store/reconciliation/import', {
        method: 'POST',
        body: form,
      });
      const json = await res.json();
      if (!json.success) throw new Error(json.error?.message ?? 'Failed to preview statement');
      return json.data;
    },
  });

  return {
    data: query.data,
    isLoading: query.isLoading,
    isFetching: query.isFetching,
    // ARGUS #1262: the page must distinguish a failed load from a reconciled
    // zero, so the caller can show an explicit error + retry and refuse to
    // export/reconcile stale data.
    isError: query.isError,
    error: query.error,
    refetch: query.refetch,
    previewCsv,
    importCsv,
    compareStatement,
    openDispute,
    updateDispute,
  };
}
