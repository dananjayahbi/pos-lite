'use client';

import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';

/**
 * M15-01 (BUG-46) — variant options for the customer pricing rule dialog.
 *
 * Variants can be numerous, so search runs server-side against the
 * promotions-scoped endpoint (live products only) and is debounced while the
 * user types. An empty selection is meaningful: it means "all variants"
 * (the API's NULL variantId).
 */

export interface VariantOption {
  id: string;
  label: string;
  retailPrice: string | number;
}

interface VariantApiRow {
  id: string;
  sku: string;
  form?: string | null;
  packSize?: string | null;
  retailPrice: string | number;
  product: { name: string };
}

export function variantOptionFromApi(row: VariantApiRow): VariantOption {
  const details = [row.form, row.packSize].filter(Boolean).join(' / ');
  return {
    id: row.id,
    label: `${row.product.name} - ${row.sku}${details ? ` - ${details}` : ''}`,
    retailPrice: row.retailPrice,
  };
}

export function useVariantOptions(searchTerm = '') {
  const trimmed = searchTerm.trim();
  const [debouncedSearch, setDebouncedSearch] = useState(trimmed);

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearch(trimmed), 250);
    return () => clearTimeout(timer);
  }, [trimmed]);

  return useQuery<VariantOption[]>({
    queryKey: ['customer-pricing-variant-options', debouncedSearch],
    queryFn: async () => {
      const params = new URLSearchParams({ limit: '50' });
      if (debouncedSearch) params.set('search', debouncedSearch);
      const res = await fetch(
        `/api/store/customer-pricing-rules/variants?${params.toString()}`,
      );
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.success) {
        throw new Error(json?.error?.message ?? 'Failed to search variants');
      }
      return ((json.data ?? []) as VariantApiRow[]).map(variantOptionFromApi);
    },
    staleTime: 5 * 60 * 1000,
  });
}
