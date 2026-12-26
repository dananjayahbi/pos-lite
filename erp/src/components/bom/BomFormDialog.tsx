'use client';

import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { toast } from 'sonner';
import { AlertTriangle, RefreshCw, Trash2 } from 'lucide-react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { useBom, useBomEligibleVariants, useCreateBom, useUpdateBom, type BomIngredientView } from '@/hooks/useBom';
import { useRawMaterials, type RawMaterialItem } from '@/hooks/useRawMaterials';
import { getUnitLabel, getUnitShortLabel } from '@/lib/services/rawMaterial.core';
import { formatQuantityWithUnit } from '@/lib/units/quantity.core';
import { SearchableSelect } from '@/components/ui/searchable-select';
import { useDropdownAnchor, dropdownPanelStyle } from '@/hooks/useDropdownAnchor';
import {
  findDuplicateRawMaterialIds,
  INGREDIENT_DUPLICATE_MESSAGE,
} from '@/lib/services/bom.core';
import {
  factoryFeedErrorMessage,
} from '@/components/raw-materials/factoryDashboardState';

interface BomFormDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  editingBomId: string | null;
}

interface IngredientRow {
  rawMaterialId: string;
  rawMaterialName?: string | undefined;
  quantityPerUnit: string;
}

interface FormState {
  variantId: string;
  name: string;
  notes: string;
  ingredients: IngredientRow[];
}

const EMPTY_FORM: FormState = {
  variantId: '',
  name: '',
  notes: '',
  ingredients: [],
};

export function BomFormDialog({ open, onOpenChange, editingBomId }: BomFormDialogProps) {
  const isEdit = editingBomId !== null;
  const {
    data: detailData,
    isError: detailError,
    error: detailErrorObj,
    isFetching: detailFetching,
    refetch: refetchDetail,
  } = useBom(editingBomId);
  // ARGUS #250: only manufactured variants without an existing BOM are offered.
  const { data: eligibleData } = useBomEligibleVariants(open && !isEdit);
  // ARGUS #254: the ingredient picker was capped at the first 100 materials.
  // It now searches server-side and keeps any already-selected row visible.
  const [materialSearch, setMaterialSearch] = useState('');
  const [debouncedMaterialSearch, setDebouncedMaterialSearch] = useState('');
  const showMaterialResults = materialSearch.trim() !== '';
  const { setAnchor, rect, measure } = useDropdownAnchor(showMaterialResults);
  const { data: materialsData, isPlaceholderData: materialsStale } = useRawMaterials({
    limit: 50,
    ...(debouncedMaterialSearch ? { search: debouncedMaterialSearch } : {}),
  });

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedMaterialSearch(materialSearch.trim()), 300);
    return () => clearTimeout(timer);
  }, [materialSearch]);

  const [materialCache, setMaterialCache] = useState<Map<string, RawMaterialItem>>(new Map());
  useEffect(() => {
    if (!materialsData?.data) return;
    setMaterialCache((previous) => {
      const next = new Map(previous);
      for (const material of materialsData.data) next.set(material.id, material);
      return next;
    });
  }, [materialsData]);

  const createMutation = useCreateBom();
  const updateMutation = useUpdateBom();

  const [form, setForm] = useState<FormState>(EMPTY_FORM);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    if (isEdit && detailData?.data) {
      const detail = detailData.data;
      setForm({
        variantId: detail.variantId,
        name: detail.name,
        notes: detail.notes ?? '',
        ingredients:
          detail.ingredients.length > 0
            ? detail.ingredients.map((ing: BomIngredientView) => ({
                rawMaterialId: ing.rawMaterialId,
                rawMaterialName: ing.rawMaterialName,
                quantityPerUnit: String(ing.quantityPerUnit),
              }))
            : [],
      });
    } else if (!isEdit) {
      setForm(EMPTY_FORM);
    }
    setError(null);
    setMaterialSearch('');
    setDebouncedMaterialSearch('');
  }, [open, isEdit, detailData]);

  const fetchedMaterials = materialsData?.data ?? [];
  const selectedMaterialIds = new Set(
    form.ingredients.map((row) => row.rawMaterialId).filter(Boolean),
  );
  // The current search result first, then any selected material that the search
  // no longer returned so a saved recipe keeps showing its ingredient names.
  const materials = [
    ...fetchedMaterials,
    ...[...materialCache.values()].filter(
      (cached) =>
        selectedMaterialIds.has(cached.id) &&
        !fetchedMaterials.some((material) => material.id === cached.id),
    ),
  ];

  const variants = (eligibleData?.data ?? []).map((variant) => ({
    id: variant.id,
    label: `${variant.productName} - ${variant.sku}`,
  }));
  const variantOptions = variants.map((variant) => ({
    value: variant.id,
    label: variant.label,
  }));
  const noEligibleVariants = !isEdit && eligibleData !== undefined && variants.length === 0;

  const trimmedMaterialSearch = materialSearch.trim();
  // `keepPreviousData` holds the old unfiltered list while the debounced
  // search request is in flight. Treat that as still searching so a stale list
  // never appears as matches for the new term.
  const searchSettled =
    debouncedMaterialSearch === trimmedMaterialSearch && !materialsStale;
  const searchResults = searchSettled
    ? fetchedMaterials.filter((material) => !selectedMaterialIds.has(material.id))
    : [];

  const addIngredientFromSearch = (material: RawMaterialItem) => {
    if (selectedMaterialIds.has(material.id)) return;
    setMaterialCache((previous) => {
      const next = new Map(previous);
      next.set(material.id, material);
      return next;
    });
    setForm((previous) => {
      const emptyRowIndex = previous.ingredients.findIndex(
        (row) => !row.rawMaterialId && !row.quantityPerUnit,
      );
      if (emptyRowIndex >= 0) {
        return {
          ...previous,
          ingredients: previous.ingredients.map((row, index) =>
            index === emptyRowIndex
              ? { ...row, rawMaterialId: material.id, rawMaterialName: material.name }
              : row,
          ),
        };
      }
      return {
        ...previous,
        ingredients: [
          ...previous.ingredients,
          {
            rawMaterialId: material.id,
            rawMaterialName: material.name,
            quantityPerUnit: '',
          },
        ],
      };
    });
    setMaterialSearch('');
    setDebouncedMaterialSearch('');
    setError(null);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const filled = form.ingredients.filter((r) => r.rawMaterialId && r.quantityPerUnit);
    if (filled.length === 0) {
      setError('Add at least one ingredient.');
      return;
    }
    // ARGUS #249: never send the same raw material twice; the DB unique
    // constraint would reject it as a generic failure after Save.
    if (findDuplicateRawMaterialIds(filled).length > 0) {
      setError(INGREDIENT_DUPLICATE_MESSAGE);
      return;
    }

    const run = isEdit
      ? updateMutation.mutateAsync({
          id: editingBomId as string,
          name: form.name,
          ...(form.notes ? { notes: form.notes } : {}),
          ingredients: filled,
        })
      : createMutation.mutateAsync({
          variantId: form.variantId,
          name: form.name,
          ...(form.notes ? { notes: form.notes } : {}),
          ingredients: filled,
        });
    run
      .then(() => {
        toast.success(isEdit ? 'BOM updated' : 'BOM created');
        onOpenChange(false);
      })
      .catch((err: Error) => setError(err.message));
  };

  const updateIngredient = (index: number, patch: Partial<IngredientRow>) => {
    setForm((prev) => ({
      ...prev,
      ingredients: prev.ingredients.map((row, i) => (i === index ? { ...row, ...patch } : row)),
    }));
  };

  const removeIngredient = (index: number) => {
    setForm((prev) => ({
      ...prev,
      ingredients: prev.ingredients.filter((_, i) => i !== index),
    }));
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{isEdit ? 'Edit Bill of Materials' : 'New Bill of Materials'}</DialogTitle>
          <DialogDescription>
            Specify the finished product and the raw materials consumed per unit.
          </DialogDescription>
        </DialogHeader>
        {isEdit && detailError ? (
          <div
            role="alert"
            className="flex flex-col items-center gap-2 rounded-lg border border-red-200 bg-red-50 px-4 py-8 text-center"
          >
            <AlertTriangle className="h-6 w-6 text-red-500" />
            <p className="font-body text-sm font-medium text-red-800">
              BOM details could not be loaded
            </p>
            <p className="font-body text-xs text-red-600">
              {factoryFeedErrorMessage(detailErrorObj, 'The recipe request failed.')}
            </p>
            <p className="font-body text-xs text-red-600">
              The form stays empty until the recipe loads, so Save cannot overwrite it.
            </p>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="border-red-200 bg-white text-red-700 hover:bg-red-100"
              onClick={() => refetchDetail()}
              disabled={detailFetching}
            >
              <RefreshCw className={`mr-2 h-3.5 w-3.5 ${detailFetching ? 'animate-spin' : ''}`} />
              {detailFetching ? 'Retrying…' : 'Retry'}
            </Button>
          </div>
        ) : isEdit && !detailData?.data ? (
          <p className="py-8 text-center text-sm text-mist-ink">Loading BOM details…</p>
        ) : (
        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="bom-variant">Finished product variant</Label>
            {isEdit ? (
              <Input
                id="bom-variant"
                disabled
                value={
                  detailData?.data
                    ? `${detailData.data.variantName} - ${detailData.data.variantSku}`
                    : ''
                }
              />
            ) : (
              <SearchableSelect
                id="bom-variant"
                value={form.variantId}
                onChange={(value) => setForm({ ...form, variantId: value })}
                options={variantOptions}
                placeholder="Search and select product variant"
                searchPlaceholder="Search product name or SKU…"
                emptyMessage="No matching product variants"
                maxResults={50}
              />
            )}
            {noEligibleVariants ? (
              <p className="text-xs text-mist-ink">
                No variants are available for a new BOM. Manufactured products
                either already have a recipe, or the product is traded.
              </p>
            ) : null}
          </div>

          <div className="space-y-2">
            <Label htmlFor="bom-name">BOM name</Label>
            <Input
              id="bom-name"
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              placeholder="e.g. Turmeric Capsules 500mg"
              maxLength={160}
              required
            />
          </div>

          <div className="space-y-2">
            <Label>Ingredients (per unit produced)</Label>
            <div className="space-y-2">
              <div ref={setAnchor}>
                <Input
                  placeholder="Search raw materials by name…"
                  aria-label="Search raw materials"
                  value={materialSearch}
                  onFocus={() => measure()}
                  onChange={(event) => {
                    setMaterialSearch(event.target.value);
                    measure();
                  }}
                />
              </div>
              {showMaterialResults && rect
                ? createPortal(
                    <div
                      role="listbox"
                      aria-label="Matching raw materials"
                      className="pointer-events-auto z-[1200] overflow-y-auto rounded-lg border border-mist/40 bg-pearl shadow-lg"
                      style={{ ...dropdownPanelStyle(rect), maxHeight: rect.maxHeight }}
                    >
                      {!searchSettled ? (
                        <p className="px-3 py-2 text-xs text-mist-ink">Searching…</p>
                      ) : fetchedMaterials.length === 0 ? (
                        <p className="px-3 py-2 text-xs text-mist-ink">
                          No raw materials found.
                        </p>
                      ) : searchResults.length === 0 ? (
                        <p className="px-3 py-2 text-xs text-mist-ink">
                          All matching raw materials are already added.
                        </p>
                      ) : (
                        searchResults.map((material) => (
                          <button
                            key={material.id}
                            type="button"
                            role="option"
                            aria-selected={false}
                            onClick={() => addIngredientFromSearch(material)}
                            className="flex w-full items-center justify-between gap-3 px-3 py-2 text-left text-sm transition-colors hover:bg-linen"
                          >
                            <span className="min-w-0">
                              <span className="block truncate font-medium text-espresso">
                                {material.name}
                              </span>
                              <span className="block text-xs text-mist-ink">
                                {material.categoryName}
                              </span>
                            </span>
                            <span className="shrink-0 text-right text-xs text-mist-ink">
                              Available{' '}
                              {formatQuantityWithUnit(
                                material.quantity,
                                material.unitShortLabel ?? getUnitShortLabel(material.unit),
                              )}
                            </span>
                          </button>
                        ))
                      )}
                    </div>,
                    document.body,
                  )
                : null}
              <p className="text-xs text-mist-ink">
                Showing {materials.length} material{materials.length === 1 ? '' : 's'}
                {debouncedMaterialSearch
                  ? ` matching "${debouncedMaterialSearch}"`
                  : ' - type to search the full catalogue'}
                . Select a result to add it below.
              </p>
            </div>
            <div className="space-y-2">
              <div className="grid grid-cols-[minmax(0,1fr)_90px_70px_120px_32px] gap-2 px-1 text-xs font-medium uppercase tracking-wide text-mist-ink">
                <span>Raw material</span>
                <span className="text-right">Available</span>
                <span>Unit</span>
                <span>Qty / unit</span>
                <span />
              </div>
              {form.ingredients.length === 0 ? (
                <p className="rounded-lg border border-dashed border-mist/50 px-3 py-4 text-center text-xs text-mist-ink">
                  Search above and select a raw material to add it here.
                </p>
              ) : null}
              {form.ingredients.map((row, index) => {
                const selected = materials.find((m) => m.id === row.rawMaterialId);
                return (
                  <div
                    key={index}
                    className="grid grid-cols-[minmax(0,1fr)_90px_70px_120px_32px] items-center gap-2"
                  >
                    <div className="min-w-0 truncate text-sm font-medium text-espresso">
                      {selected?.name ?? row.rawMaterialName ?? row.rawMaterialId}
                    </div>
                    <div className="text-right text-sm text-espresso">
                      {selected ? selected.quantity : '-'}
                    </div>
                    <div className="text-sm text-mist-ink">
                      {selected ? (selected.unitName ?? getUnitLabel(selected.unit)) : '-'}
                    </div>
                    <div className="relative">
                      <Input
                        inputMode="decimal"
                        className="pr-10"
                        placeholder="0"
                        value={row.quantityPerUnit}
                        onChange={(e) =>
                          updateIngredient(index, { quantityPerUnit: e.target.value })
                        }
                      />
                      <span className="pointer-events-none absolute inset-y-0 right-2 flex items-center text-xs text-mist-ink">
                        {selected
                          ? (selected.unitShortLabel ?? getUnitShortLabel(selected.unit))
                          : ''}
                      </span>
                    </div>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="text-red-600"
                      aria-label="Remove ingredient"
                      onClick={() => removeIngredient(index)}
                    >
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="space-y-2">
            <Label htmlFor="bom-notes">Notes (optional)</Label>
            <Textarea
              id="bom-notes"
              value={form.notes}
              onChange={(e) => setForm({ ...form, notes: e.target.value })}
              rows={2}
              placeholder="Any notes about this recipe"
            />
          </div>

          {error ? <p className="text-sm text-red-600">{error}</p> : null}

          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
              disabled={createMutation.isPending || updateMutation.isPending}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              disabled={
                createMutation.isPending ||
                updateMutation.isPending ||
                noEligibleVariants ||
                (!isEdit && !form.variantId)
              }
            >
              {createMutation.isPending || updateMutation.isPending ? 'Saving…' : 'Save BOM'}
            </Button>
          </DialogFooter>
        </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
