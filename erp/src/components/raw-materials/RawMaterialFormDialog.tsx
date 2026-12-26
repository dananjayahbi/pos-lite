'use client';

import { useEffect, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Plus } from 'lucide-react';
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import type { RawMaterialItem } from '@/hooks/useRawMaterials';
import { invalidateRawMaterialSurfaces } from '@/lib/factory/factoryQueries';
import { dedupeLabeledOptions } from '@/lib/services/rawMaterial.core';
import { formatRupee } from '@/lib/format';
import { isValidQuantityForUnit } from '@/lib/units/quantity.core';
import {
  useCreateRawMaterialCategory,
  useRawMaterialCategories,
} from '@/hooks/useRawMaterialCategories';
import {
  useCreateRawMaterialUnit,
  useRawMaterialUnits,
} from '@/hooks/useRawMaterialUnits';

interface RawMaterialFormDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  material: RawMaterialItem | null; // null = create
}

interface FormState {
  name: string;
  category: string;
  unit: string;
  quantity: string;
  lowStockThreshold: string;
  unitCost: string;
  description: string;
}

const DEFAULT_CATEGORY = 'OILS_LIQUIDS';

const EMPTY: FormState = {
  name: '',
  category: DEFAULT_CATEGORY,
  unit: 'LITERS',
  quantity: '0',
  lowStockThreshold: '0',
  unitCost: '0',
  description: '',
};

function toFormState(material: RawMaterialItem | null): FormState {
  if (!material) return { ...EMPTY };
  return {
    name: material.name,
    category: material.category,
    unit: material.unit,
    quantity: String(material.quantity),
    lowStockThreshold: String(material.lowStockThreshold),
    unitCost: String(material.unitCost),
    description: material.description ?? '',
  };
}

export function RawMaterialFormDialog({
  open,
  onOpenChange,
  material,
}: RawMaterialFormDialogProps) {
  const queryClient = useQueryClient();
  const { data: categoriesData } = useRawMaterialCategories();
  const createCategoryMutation = useCreateRawMaterialCategory();
  const categories = (categoriesData?.data ?? []).filter((category) => category.isActive);

  const { data: unitsData } = useRawMaterialUnits();
  const createUnitMutation = useCreateRawMaterialUnit();
  const units = (unitsData?.data ?? []).filter((unit) => unit.isActive);

  const [form, setForm] = useState<FormState>(EMPTY);
  const [error, setError] = useState<string | null>(null);
  const [categoryDialogOpen, setCategoryDialogOpen] = useState(false);
  const [categoryDialogError, setCategoryDialogError] = useState<string | null>(null);
  const [newCategoryName, setNewCategoryName] = useState('');
  const [unitDialogOpen, setUnitDialogOpen] = useState(false);
  const [unitDialogError, setUnitDialogError] = useState<string | null>(null);
  const [newUnitName, setNewUnitName] = useState('');
  const [newUnitShortLabel, setNewUnitShortLabel] = useState('');
  const isEdit = material !== null;
  // ARGUS #241: stock is not editable here, and the unit cannot change while a
  // positive quantity is stored (there is no conversion factor — "17 kg" must
  // not silently become "17 L").
  const quantityOnHand = material?.quantity ?? 0;
  const unitLocked = isEdit && quantityOnHand > 0;

  // Keep the select valid when the tenant removed the material's category, and
  // fall back to the first active category when creating a new material.
  const currentCategoryMissing =
    Boolean(form.category) && !categories.some((category) => category.key === form.category);
  const categoryOptions = dedupeLabeledOptions(
    isEdit && currentCategoryMissing
      ? [
          { id: 'current', key: form.category, name: material?.categoryName ?? form.category },
          ...categories,
        ]
      : categories,
    form.category,
  );
  const selectedCategory =
    isEdit && currentCategoryMissing
      ? form.category
      : categories.some((category) => category.key === form.category)
        ? form.category
        : (categories[0]?.key ?? form.category);
  const selectedCategoryLabel = categoryOptions.find(
    (category) => category.key === selectedCategory,
  )?.name;

  // Same fallback contract as categories: keep an edit form valid even if the
  // tenant removed the material's unit, and default new materials to the first
  // active unit from the tenant's catalog.
  const currentUnitMissing =
    Boolean(form.unit) && !units.some((unit) => unit.key === form.unit);
  const unitOptions = dedupeLabeledOptions(
    isEdit && currentUnitMissing
      ? [
          {
            id: 'current',
            key: form.unit,
            name: material?.unitName ?? form.unit,
            shortLabel: material?.unitShortLabel ?? form.unit,
            allowDecimal: material?.unitAllowDecimal ?? false,
          },
          ...units,
        ]
      : units,
    form.unit,
  );
  const selectedUnit =
    isEdit && currentUnitMissing
      ? form.unit
      : units.some((unit) => unit.key === form.unit)
        ? form.unit
        : (units[0]?.key ?? form.unit);
  const selectedUnitOption = unitOptions.find((unit) => unit.key === selectedUnit);
  const selectedUnitLabel = selectedUnitOption
    ? `${selectedUnitOption.name}${
        selectedUnitOption.shortLabel && selectedUnitOption.shortLabel !== selectedUnitOption.name
          ? ` (${selectedUnitOption.shortLabel})`
          : ''
      }`
    : undefined;
  const selectedUnitShortLabel =
    selectedUnitOption?.shortLabel ?? material?.unitShortLabel ?? form.unit;
  const unitAllowDecimal =
    selectedUnitOption?.allowDecimal ?? material?.unitAllowDecimal ?? false;

  useEffect(() => {
    if (open) {
      // Reset the form from the selected material each time the dialog opens.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setForm(toFormState(material));
      setError(null);
      setCategoryDialogOpen(false);
      setCategoryDialogError(null);
      setNewCategoryName('');
      setUnitDialogOpen(false);
      setUnitDialogError(null);
      setNewUnitName('');
      setNewUnitShortLabel('');
    }
  }, [open, material]);

  const handleCreateCategory = () => {
    const name = newCategoryName.trim();
    if (!name) return;
    setCategoryDialogError(null);
    createCategoryMutation
      .mutateAsync(name)
      .then((json: { data?: { key?: string } } | null) => {
        const key = json?.data?.key;
        setNewCategoryName('');
        setCategoryDialogOpen(false);
        toast.success('Category added');
        if (key) {
          // Let the new option mount (and register with Radix's native select)
          // before switching the value, otherwise the hidden select can reset
          // the category back to an empty value.
          window.setTimeout(() => {
            setForm((prev) => ({ ...prev, category: key }));
          }, 0);
        }
      })
      .catch((err: Error) => setCategoryDialogError(err.message));
  };

  const handleCreateUnit = () => {
    const name = newUnitName.trim();
    if (!name) return;
    setUnitDialogError(null);
    createUnitMutation
      .mutateAsync({
        name,
        ...(newUnitShortLabel.trim() ? { shortLabel: newUnitShortLabel.trim() } : {}),
      })
      .then((json: { data?: { key?: string } } | null) => {
        const key = json?.data?.key;
        setNewUnitName('');
        setNewUnitShortLabel('');
        setUnitDialogOpen(false);
        toast.success('Unit added');
        if (key) {
          // Let the new option mount (and register with Radix's native select)
          // before switching the value, otherwise the hidden select can reset
          // the unit back to an empty value.
          window.setTimeout(() => {
            setForm((prev) => ({ ...prev, unit: key }));
          }, 0);
        }
      })
      .catch((err: Error) => setUnitDialogError(err.message));
  };

  const mutation = useMutation({
    mutationFn: async () => {
      const sharedPayload = {
        name: form.name,
        category: selectedCategory,
        unit: selectedUnit,
        lowStockThreshold: form.lowStockThreshold || '0',
        unitCost: form.unitCost || '0',
        description: form.description || undefined,
      };
      // ARGUS #241: the edit payload never carries `quantity`; opening stock is
      // only settable at creation, then evolves through Adjust stock.
      const payload = isEdit
        ? sharedPayload
        : { ...sharedPayload, quantity: form.quantity || '0' };
      const res = await fetch(
        isEdit ? `/api/store/raw-materials/${material?.id}` : '/api/store/raw-materials',
        {
          method: isEdit ? 'PATCH' : 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        },
      );
      const json = await res.json();
      if (!res.ok) throw new Error(json.error?.message ?? 'Request failed');
      return json;
    },
    onSuccess: () => {
      toast.success(isEdit ? 'Raw material updated' : 'Raw material created');
      void invalidateRawMaterialSurfaces(queryClient);
      onOpenChange(false);
    },
    onError: (err: Error) => {
      setError(err.message);
    },
  });

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const qty = Number((form.quantity || '0').trim());
    const threshold = Number((form.lowStockThreshold || '0').trim());
    const validQty =
      /^\d+(\.\d+)?$/.test((form.quantity || '0').trim()) &&
      isValidQuantityForUnit(qty, unitAllowDecimal, { positive: false });
    if (!validQty) {
      setError(
        unitAllowDecimal
          ? 'Opening quantity must be 0 or more with up to 4 decimal places.'
          : `Opening quantity must be a whole number for ${selectedUnitShortLabel}.`,
      );
      return;
    }
    const validThreshold =
      /^\d+(\.\d+)?$/.test((form.lowStockThreshold || '0').trim()) &&
      isValidQuantityForUnit(threshold, unitAllowDecimal, { positive: false });
    if (!validThreshold) {
      setError(
        unitAllowDecimal
          ? 'Low stock threshold must be 0 or more with up to 4 decimal places.'
          : `Low stock threshold must be a whole number for ${selectedUnitShortLabel}.`,
      );
      return;
    }
    mutation.mutate();
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{isEdit ? 'Edit raw material' : 'Add raw material'}</DialogTitle>
          <DialogDescription>
            {isEdit
              ? 'Update the details for this raw material.'
              : 'Create a new bulk ingredient or packaging item to track on the factory floor.'}
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="rm-name">Name</Label>
            <Input
              id="rm-name"
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              placeholder="e.g. Coconut Oil"
              required
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <Label htmlFor="rm-category">Category</Label>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="h-6 px-1 text-xs text-terracotta hover:text-terracotta hover:underline"
                  onClick={() => setCategoryDialogOpen(true)}
                >
                  <Plus className="mr-1 h-3 w-3" /> New
                </Button>
              </div>
              <Select
                value={selectedCategory}
                onValueChange={(value) => setForm({ ...form, category: value })}
              >
                <SelectTrigger id="rm-category">
                  <SelectValue placeholder="Select category">
                    {selectedCategoryLabel}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {categoryOptions.map((category) => (
                    <SelectItem key={category.id} value={category.key}>
                      {category.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <Label htmlFor="rm-unit">Unit</Label>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="h-6 px-1 text-xs text-terracotta hover:text-terracotta hover:underline"
                  onClick={() => setUnitDialogOpen(true)}
                  disabled={unitLocked}
                  title={unitLocked ? 'Adjust stock to zero to add or change the unit' : undefined}
                >
                  <Plus className="mr-1 h-3 w-3" /> New
                </Button>
              </div>
              <Select
                value={selectedUnit}
                onValueChange={(value) => {
                  setError(null);
                  setForm({ ...form, unit: value });
                }}
                disabled={unitLocked}
              >
                <SelectTrigger id="rm-unit">
                  <SelectValue placeholder="Select unit">{selectedUnitLabel}</SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {unitOptions.map((unit) => (
                    <SelectItem key={unit.id} value={unit.key}>
                      {unit.name}
                      {unit.shortLabel && unit.shortLabel !== unit.name
                        ? ` (${unit.shortLabel})`
                        : ''}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {unitLocked ? (
                <p className="text-xs text-amber-700">
                  Unit is locked while stock is on hand ({quantityOnHand}{' '}
                  {material?.unitShortLabel}). Adjust the stock to zero to change it.
                </p>
              ) : null}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-2">
              {isEdit ? (
                <>
                  <Label>Quantity on hand</Label>
                  <div className="flex h-9 items-center rounded-md border border-mist bg-mist/20 px-3 font-body text-sm text-espresso">
                    {quantityOnHand} {material?.unitShortLabel}
                  </div>
                  <p className="text-xs text-mist-ink">
                    Stock changes only through Adjust stock, which records a delta and a reason.
                  </p>
                </>
              ) : (
                <>
                  <Label htmlFor="rm-quantity">
                    Opening quantity ({selectedUnitShortLabel})
                  </Label>
                  <Input
                    id="rm-quantity"
                    inputMode="decimal"
                    value={form.quantity}
                    onChange={(e) => setForm({ ...form, quantity: e.target.value })}
                    placeholder={unitAllowDecimal ? 'e.g. 2.5' : '0'}
                  />
                </>
              )}
            </div>
            <div className="space-y-2">
              <Label htmlFor="rm-threshold">
                Low stock threshold ({selectedUnitShortLabel})
              </Label>
              <Input
                id="rm-threshold"
                inputMode="decimal"
                value={form.lowStockThreshold}
                onChange={(e) => setForm({ ...form, lowStockThreshold: e.target.value })}
                placeholder={unitAllowDecimal ? 'e.g. 5.5' : '0'}
              />
            </div>
          </div>
          <p className="text-xs text-mist-ink">
            {unitAllowDecimal
              ? `${selectedUnitLabel ?? selectedUnitShortLabel} allows decimal quantities (up to 4 decimal places).`
              : `${selectedUnitLabel ?? selectedUnitShortLabel} allows whole numbers only.`}
          </p>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-2">
              <Label htmlFor="rm-unit-cost">Cost per unit (Rs.)</Label>
              <Input
                id="rm-unit-cost"
                inputMode="decimal"
                value={form.unitCost}
                onChange={(e) => setForm({ ...form, unitCost: e.target.value })}
                placeholder="0.00"
              />
              <p className="text-xs text-mist-ink">
                Used for raw-material valuation and the material cost of production.
              </p>
            </div>
            {isEdit ? (
              <div className="space-y-2">
                <Label>Stock value</Label>
                <div className="flex h-9 items-center rounded-md border border-mist bg-mist/20 px-3 font-body text-sm text-espresso">
                  {formatRupee(material?.stockValue ?? 0)}
                </div>
              </div>
            ) : null}
          </div>

          <div className="space-y-2">
            <Label htmlFor="rm-description">Description (optional)</Label>
            <Textarea
              id="rm-description"
              value={form.description}
              onChange={(e) => setForm({ ...form, description: e.target.value })}
              rows={3}
              placeholder="Notes about this material"
            />
          </div>

          {error ? <p className="text-sm text-red-600">{error}</p> : null}

          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
              disabled={mutation.isPending}
            >
              Cancel
            </Button>
            <Button type="submit" disabled={mutation.isPending}>
              {mutation.isPending ? 'Saving…' : isEdit ? 'Save changes' : 'Create'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>

      {/* Add new category popup — auto-selects the created category. */}
      <Dialog
        open={categoryDialogOpen}
        onOpenChange={(nextOpen) => {
          setCategoryDialogOpen(nextOpen);
          if (!nextOpen) {
            setCategoryDialogError(null);
            setNewCategoryName('');
          }
        }}
      >
        <DialogContent className="sm:max-w-[400px]">
          <DialogHeader>
            <DialogTitle className="font-display">New Category</DialogTitle>
            <DialogDescription>
              Add a category and select it for this raw material.
            </DialogDescription>
          </DialogHeader>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              handleCreateCategory();
            }}
            className="space-y-4 pt-2"
          >
            <div className="space-y-1.5">
              <Label htmlFor="new-rm-category">Category name</Label>
              <Input
                id="new-rm-category"
                value={newCategoryName}
                onChange={(e) => setNewCategoryName(e.target.value)}
                placeholder="e.g. Bottles & Caps"
                autoFocus
              />
            </div>
            {categoryDialogError ? (
              <p className="text-sm text-red-600">{categoryDialogError}</p>
            ) : null}
            <div className="flex justify-end gap-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => setCategoryDialogOpen(false)}
                disabled={createCategoryMutation.isPending}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                disabled={createCategoryMutation.isPending || !newCategoryName.trim()}
                className="bg-espresso text-pearl hover:bg-espresso/90"
              >
                {createCategoryMutation.isPending ? 'Saving…' : 'Save Category'}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      {/* Add new unit popup — auto-selects the created unit. */}
      <Dialog
        open={unitDialogOpen}
        onOpenChange={(nextOpen) => {
          setUnitDialogOpen(nextOpen);
          if (!nextOpen) {
            setUnitDialogError(null);
            setNewUnitName('');
            setNewUnitShortLabel('');
          }
        }}
      >
        <DialogContent className="sm:max-w-[400px]">
          <DialogHeader>
            <DialogTitle className="font-display">New Unit</DialogTitle>
            <DialogDescription>
              Add a unit and select it for this raw material.
            </DialogDescription>
          </DialogHeader>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              handleCreateUnit();
            }}
            className="space-y-4 pt-2"
          >
            <div className="space-y-1.5">
              <Label htmlFor="new-rm-unit">Unit name</Label>
              <Input
                id="new-rm-unit"
                value={newUnitName}
                onChange={(e) => setNewUnitName(e.target.value)}
                placeholder="e.g. Bottles"
                autoFocus
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="new-rm-unit-short">Short label (optional)</Label>
              <Input
                id="new-rm-unit-short"
                value={newUnitShortLabel}
                onChange={(e) => setNewUnitShortLabel(e.target.value)}
                placeholder="e.g. btl"
                maxLength={20}
              />
            </div>
            {unitDialogError ? <p className="text-sm text-red-600">{unitDialogError}</p> : null}
            <div className="flex justify-end gap-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => setUnitDialogOpen(false)}
                disabled={createUnitMutation.isPending}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                disabled={createUnitMutation.isPending || !newUnitName.trim()}
                className="bg-espresso text-pearl hover:bg-espresso/90"
              >
                {createUnitMutation.isPending ? 'Saving…' : 'Save Unit'}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </Dialog>
  );
}
