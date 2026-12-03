'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { Plus, Settings2, AlertTriangle, RefreshCw } from 'lucide-react';
import { toast } from 'sonner';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { PERMISSIONS } from '@/lib/constants/permissions';
import { RawMaterialTable } from '@/components/raw-materials/RawMaterialTable';
import { RawMaterialFormDialog } from '@/components/raw-materials/RawMaterialFormDialog';
import { RawMaterialAdjustDialog } from '@/components/raw-materials/RawMaterialAdjustDialog';
import { RawMaterialHistoryDialog } from '@/components/raw-materials/RawMaterialHistoryDialog';
import { useRawMaterials } from '@/hooks/useRawMaterials';
import type { RawMaterialItem } from '@/hooks/useRawMaterials';
import { useRawMaterialCategories } from '@/hooks/useRawMaterialCategories';
import { RawMaterialCategoryManagerDialog } from '@/components/raw-materials/RawMaterialCategoryManagerDialog';
import { invalidateRawMaterialSurfaces } from '@/lib/factory/factoryQueries';
import {
  parseRawMaterialStockStatus,
  type RawMaterialStockStatus,
} from '@/lib/services/rawMaterial.core';

interface RawMaterialListClientProps {
  permissions: string[];
}

export function RawMaterialListClient({ permissions }: RawMaterialListClientProps) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const queryClient = useQueryClient();

  const page = Number(searchParams.get('page') ?? '1');
  const limit = 25;
  const search = searchParams.get('search') ?? undefined;
  const categoryRaw = searchParams.get('category');
  const category = categoryRaw ?? undefined;
  const { data: categoriesData } = useRawMaterialCategories();
  const categories = categoriesData?.data ?? [];
  const stockStatus: RawMaterialStockStatus | undefined = parseRawMaterialStockStatus(
    searchParams.get('stockStatus'),
  );

  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<RawMaterialItem | null>(null);
  const [adjustTarget, setAdjustTarget] = useState<RawMaterialItem | null>(null);
  const [historyTarget, setHistoryTarget] = useState<RawMaterialItem | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<RawMaterialItem | null>(null);
  const [categoryManagerOpen, setCategoryManagerOpen] = useState(false);

  const [searchInput, setSearchInput] = useState(search ?? '');

  useEffect(() => {
    setSearchInput(search ?? '');
  }, [search]);

  useEffect(() => {
    const timer = setTimeout(() => {
      updateParams({ search: searchInput || null, page: '1' });
    }, 350);
    return () => clearTimeout(timer);
  }, [searchInput]);

  const canCreate = permissions.includes(PERMISSIONS.RAW_MATERIAL.createRawMaterial);
  const canEdit = permissions.includes(PERMISSIONS.RAW_MATERIAL.editRawMaterial);
  const canDelete = permissions.includes(PERMISSIONS.RAW_MATERIAL.deleteRawMaterial);
  const canAdjust = permissions.includes(PERMISSIONS.RAW_MATERIAL.adjustRawMaterialStock);

  const filters = useMemo(
    () => ({ search, category, stockStatus, page, limit }),
    [search, category, stockStatus, page],
  );

  const { data, isLoading, isError, error, isFetching, refetch } = useRawMaterials(filters);
  const materials = data?.data ?? [];
  const total = data?.meta?.total ?? 0;
  const totalPages = data?.meta?.totalPages ?? 1;

  const updateParams = useCallback(
    (updates: Record<string, string | null>) => {
      const params = new URLSearchParams(searchParams.toString());
      for (const [key, value] of Object.entries(updates)) {
        if (value === null) params.delete(key);
        else params.set(key, value);
      }
      router.push(`/factory/raw-materials?${params.toString()}`);
    },
    [router, searchParams],
  );

  const deleteMutation = useMutation({
    mutationFn: async (id: string) => {
      const res = await fetch(`/api/store/raw-materials/${id}`, { method: 'DELETE' });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error?.message ?? 'Request failed');
      return json;
    },
    onSuccess: () => {
      toast.success('Raw material deleted');
      void invalidateRawMaterialSurfaces(queryClient);
      setDeleteTarget(null);
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const showFrom = (page - 1) * limit + 1;
  const showTo = Math.min(page * limit, total);

  return (
    <div className="space-y-6 p-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="font-display text-2xl font-bold text-espresso">Raw Materials</h1>
          <p className="mt-1 font-body text-sm text-mist-ink">
            Track bulk ingredients and packaging items (oils, powders, bottles, caps) by
            liter, kilogram, or unit.
          </p>
        </div>
        <div className="flex items-center gap-2">
          {canEdit && (
            <Button variant="outline" onClick={() => setCategoryManagerOpen(true)}>
              <Settings2 className="mr-2 h-4 w-4" /> Categories
            </Button>
          )}
          {canCreate && (
            <Button
              onClick={() => {
                setEditing(null);
                setFormOpen(true);
              }}
            >
              <Plus className="mr-2 h-4 w-4" /> Add raw material
            </Button>
          )}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <div className="w-full max-w-xs">
          <Input
            placeholder="Search materials…"
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
          />
        </div>
        <Select
          value={category ?? 'all'}
          onValueChange={(value) => updateParams({ category: value === 'all' ? null : value, page: '1' })}
        >
          <SelectTrigger className="w-44">
            <SelectValue placeholder="All categories" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All categories</SelectItem>
            {categories.map((cat) => (
              <SelectItem key={cat.id} value={cat.key}>
                {cat.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select
          value={stockStatus ?? 'all'}
          onValueChange={(value) => updateParams({ stockStatus: value === 'all' ? null : value, page: '1' })}
        >
          <SelectTrigger className="w-40">
            <SelectValue placeholder="All statuses" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All statuses</SelectItem>
            <SelectItem value="OK">In stock</SelectItem>
            <SelectItem value="LOW">Low stock</SelectItem>
            <SelectItem value="OUT">Out of stock</SelectItem>
          </SelectContent>
        </Select>
      </div>

      <div className="rounded-lg border bg-white shadow-sm">
        {isError ? (
          // ARGUS #1179: a failed load must not render the "no materials yet"
          // empty state; give the operator the failure and a retry.
          <div
            role="alert"
            className="flex flex-col items-center gap-3 px-4 py-16 text-center"
          >
            <AlertTriangle className="h-10 w-10 text-red-500" />
            <p className="font-body text-lg font-medium text-red-800">
              Raw materials could not be loaded
            </p>
            <p className="max-w-md font-body text-sm text-red-600">
              {error instanceof Error && error.message
                ? error.message
                : 'The raw materials request failed.'}{' '}
              This is a load failure, not an empty module.
            </p>
            <Button
              variant="outline"
              size="sm"
              className="border-red-200 text-red-700 hover:bg-red-50"
              onClick={() => void refetch()}
              disabled={isFetching}
            >
              <RefreshCw className={`mr-2 h-4 w-4 ${isFetching ? 'animate-spin' : ''}`} />
              {isFetching ? 'Retrying…' : 'Retry'}
            </Button>
          </div>
        ) : (
          <RawMaterialTable
            materials={materials}
            isLoading={isLoading}
            canEdit={canEdit}
            canDelete={canDelete}
            canAdjust={canAdjust}
            onEdit={(m) => {
              setEditing(m);
              setFormOpen(true);
            }}
            onDelete={(m) => setDeleteTarget(m)}
            onAdjust={(m) => setAdjustTarget(m)}
            onHistory={(m) => setHistoryTarget(m)}
          />
        )}

        {!isError && total > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-t px-4 py-3 text-sm text-mist-ink">
            <span>
              Showing {showFrom}–{showTo} of {total}
            </span>
            <div className="flex items-center gap-2">
              <Button
                variant="outline"
                size="sm"
                disabled={page <= 1}
                onClick={() => updateParams({ page: String(page - 1) })}
              >
                Previous
              </Button>
              <span>
                Page {page} of {totalPages}
              </span>
              <Button
                variant="outline"
                size="sm"
                disabled={page >= totalPages}
                onClick={() => updateParams({ page: String(page + 1) })}
              >
                Next
              </Button>
            </div>
          </div>
        )}
      </div>

      <RawMaterialCategoryManagerDialog
        open={categoryManagerOpen}
        onOpenChange={setCategoryManagerOpen}
      />
      <RawMaterialFormDialog
        open={formOpen}
        onOpenChange={setFormOpen}
        material={editing}
      />
      <RawMaterialAdjustDialog
        open={adjustTarget !== null}
        onOpenChange={(open) => !open && setAdjustTarget(null)}
        material={adjustTarget}
      />
      <RawMaterialHistoryDialog
        open={historyTarget !== null}
        onOpenChange={(open) => !open && setHistoryTarget(null)}
        material={historyTarget}
      />

      <Dialog open={deleteTarget !== null} onOpenChange={(open) => !open && setDeleteTarget(null)}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>Delete raw material</DialogTitle>
            <DialogDescription>
              {deleteTarget && deleteTarget.quantity > 0 ? (
                <>
                  <span className="font-medium text-espresso">{deleteTarget.name}</span> still has{' '}
                  <span className="font-medium text-espresso">
                    {deleteTarget.quantity} {deleteTarget.unitShortLabel}
                  </span>{' '}
                  on hand. Deleting would hide those units from the list, stats and valuation without
                  writing them off. Adjust the stock to zero first.
                </>
              ) : (
                <>
                  Delete{' '}
                  <span className="font-medium text-espresso">{deleteTarget?.name}</span>? It will be
                  hidden from the list, stats and valuation. Deletion is only allowed when no stock is
                  on hand and no active bill of materials uses the material.
                </>
              )}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            {deleteTarget && deleteTarget.quantity > 0 ? (
              <>
                <Button variant="outline" onClick={() => setDeleteTarget(null)}>
                  Cancel
                </Button>
                <Button
                  onClick={() => {
                    setAdjustTarget(deleteTarget);
                    setDeleteTarget(null);
                  }}
                >
                  Adjust stock
                </Button>
              </>
            ) : (
              <>
                <Button variant="outline" onClick={() => setDeleteTarget(null)}>
                  Cancel
                </Button>
                <Button
                  variant="destructive"
                  disabled={deleteMutation.isPending}
                  onClick={() => deleteTarget && deleteMutation.mutate(deleteTarget.id)}
                >
                  {deleteMutation.isPending ? 'Deleting…' : 'Delete'}
                </Button>
              </>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
