'use client';

import { useCallback, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Label } from '@/components/ui/label';
import { SupplierSheet, type SupplierFromAPI } from '@/components/suppliers/SupplierSheet';

import { poQueryKeys } from './poQueryKeys';

/**
 * Supplier picker for the create form. Shares the cached supplier list with the
 * suppliers page so switching between them costs no extra request.
 */
interface SupplierOption {
  id: string;
  name: string;
}

interface SupplierOptionsResponse {
  success: boolean;
  data: { suppliers: SupplierOption[] };
}

interface POSupplierFieldProps {
  value: string;
  onChange: (supplierId: string) => void;
  error?: string | undefined;
  disabled?: boolean | undefined;
  canCreateSupplier?: boolean | undefined;
}

export function POSupplierField({
  value,
  onChange,
  error,
  disabled,
  canCreateSupplier = false,
}: POSupplierFieldProps) {
  const queryClient = useQueryClient();
  const [supplierSheetOpen, setSupplierSheetOpen] = useState(false);
  const { data, isLoading } = useQuery<SupplierOptionsResponse>({
    queryKey: poQueryKeys.supplierOptions(),
    queryFn: () => fetch('/api/store/suppliers?limit=100').then((r) => r.json()),
    staleTime: 60_000,
  });

  const suppliers = data?.data?.suppliers ?? [];

  const handleSupplierCreated = useCallback(
    (supplier?: SupplierFromAPI) => {
      if (!supplier) {
        void queryClient.invalidateQueries({ queryKey: poQueryKeys.supplierOptions() });
        return;
      }

      // Add the new supplier to the picker cache immediately so the controlled
      // Select can render its name the moment we auto-select it.
      queryClient.setQueryData<SupplierOptionsResponse>(poQueryKeys.supplierOptions(), (current) => {
        const existing = current?.data?.suppliers ?? [];
        const next = existing.some((option) => option.id === supplier.id)
          ? existing
          : [...existing, { id: supplier.id, name: supplier.name }];
        return { success: true, data: { suppliers: next } };
      });
      onChange(supplier.id);
    },
    [onChange, queryClient],
  );

  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between gap-2">
        <Label htmlFor="po-supplier">Supplier *</Label>
        {canCreateSupplier ? (
          <button
            type="button"
            onClick={() => setSupplierSheetOpen(true)}
            disabled={disabled}
            className="inline-flex items-center gap-1 font-body text-sm font-medium text-terracotta hover:underline disabled:pointer-events-none disabled:opacity-50"
          >
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            Create new supplier
          </button>
        ) : null}
      </div>
      <Select
        value={value}
        onValueChange={onChange}
        {...(disabled !== undefined ? { disabled } : {})}
      >
        <SelectTrigger id="po-supplier" className="w-full">
          <SelectValue placeholder={isLoading ? 'Loading suppliers…' : 'Select a supplier'} />
        </SelectTrigger>
        <SelectContent>
          {suppliers.map((supplier) => (
            <SelectItem key={supplier.id} value={supplier.id}>
              {supplier.name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {error ? <p className="text-sm text-red-600">{error}</p> : null}
      {canCreateSupplier ? (
        <SupplierSheet
          open={supplierSheetOpen}
          onOpenChange={setSupplierSheetOpen}
          onSuccess={handleSupplierCreated}
        />
      ) : null}
    </div>
  );
}
