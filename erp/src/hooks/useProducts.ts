'use client';

import { useQuery, keepPreviousData } from '@tanstack/react-query';
import type { TaxRuleValue } from '@/lib/constants/product-options';

/**
 * Product filters for the inventory list.
 *
 * `gender` and `genders` were removed — clothing-specific.
 * Use `search`, `categories`, `brands`, `isArchived`, `status` instead.
 */
export interface ProductFilters {
  search?: string | undefined;
  categoryId?: string | undefined;
  categories?: string | undefined;
  brandId?: string | undefined;
  brands?: string | undefined;
  /** Comma-separated variant forms (OIL, POWDER, ...). */
  forms?: string | undefined;
  isArchived?: string | undefined;
  status?: string | undefined;
  page?: number | undefined;
  limit?: number | undefined;
}

export interface ProductListItem {
  id: string;
  name: string;
  description: string | null;
  isArchived: boolean;
  showOnPos?: boolean;
  showOnWebsite?: boolean;
  lowStockAlertsEnabled?: boolean;
  tags: string[];
  /** Product tax rule — feeds the POS cart's per-line tax preview. */
  taxRule?: TaxRuleValue | null;
  mainImageUrl: string | null;
  mainImageThumbnailUrl: string | null;
  category: { id: string; name: string } | null;
  brand: { id: string; name: string } | null;
  _count: { variants: number };
  variants?: Array<{
    id: string;
    sku: string;
    barcode: string | null;
    form: string | null;
    packSize: string | null;
    unit?: string | undefined;
    unitName?: string | undefined;
    unitShortLabel?: string | undefined;
    unitAllowDecimal?: boolean | undefined;
    stockQuantity: number;
    lowStockThreshold: number;
    imageUrls: string[];
    thumbnailImageUrls: string[];
    retailPrice: number;
    batchTrackings?: Array<{
      id: string;
      batchNumber: string;
      expiryDate: string | null;
      quantity: number;
    }>;
  }>;
}

interface ProductListResponse {
  success: boolean;
  data: ProductListItem[];
  meta: {
    page: number;
    limit: number;
    total: number;
    /** Live variant rows matching the same filters (ARGUS #158). */
    variantTotal?: number;
    totalPages: number;
  };
}

export function useProducts(filters: ProductFilters = {}) {
  const params = new URLSearchParams();
  if (filters.search) params.set('search', filters.search);
  if (filters.categoryId) params.set('categoryId', filters.categoryId);
  if (filters.brandId) params.set('brandId', filters.brandId);
  if (filters.isArchived) params.set('isArchived', filters.isArchived);
  if (filters.categories) params.set('categories', filters.categories);
  if (filters.brands) params.set('brands', filters.brands);
  if (filters.forms) params.set('forms', filters.forms);
  if (filters.status) params.set('status', filters.status);
  params.set('page', String(filters.page ?? 1));
  params.set('limit', String(filters.limit ?? 25));

  const queryString = params.toString();

  return useQuery<ProductListResponse>({
    queryKey: ['products', queryString],
    queryFn: async () => {
      const res = await fetch(`/api/store/products?${queryString}`);
      if (!res.ok) throw new Error('Failed to fetch products');
      return res.json();
    },
    staleTime: 30_000,
    placeholderData: keepPreviousData,
  });
}