'use client';

import { useQuery } from '@tanstack/react-query';

import type { CustomerTagOption } from '@/lib/services/customerTag.core';

/**
 * ARGUS #333 — existing customer tags for the customer-pricing editor.
 *
 * `GET /api/store/customers/tags` returns canonical upper-case tags with a
 * customer count. The picker is the canonical source; the API still enforces
 * the tag exists so a free-form edit cannot create a dead rule.
 */
export function useCustomerTagOptions(enabled = true) {
  return useQuery<CustomerTagOption[]>({
    queryKey: ['customer-tag-options'],
    queryFn: async () => {
      const res = await fetch('/api/store/customers/tags');
      // ARGUS #1219: a failed read must surface as an error, not as an empty
      // tag list that the dialog renders as "no customer has a tag yet".
      if (!res.ok) throw new Error('Failed to load customer tags');
      const json = await res.json();
      return (json.data ?? []) as CustomerTagOption[];
    },
    enabled,
    retry: false,
    staleTime: 60 * 1000,
  });
}
