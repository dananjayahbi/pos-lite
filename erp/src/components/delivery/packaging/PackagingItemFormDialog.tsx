'use client';

import { useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import { standardSchemaResolver } from '@hookform/resolvers/standard-schema';
import { Settings2 } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { PackagingCategoryEditor } from '@/components/delivery/packaging/PackagingCategoryEditor';
import { usePackagingCategories, type PackagingItemRow } from '@/hooks/delivery/usePackaging';
import {
  CreatePackagingItemSchema,
  PACKAGING_UNITS,
  type PackagingUnit,
} from '@/lib/validators/packaging.validators';
import {
  getPackagingUnitLabel,
  getPackagingUnitShortLabel,
  formatPackagingQuantity,
} from '@/lib/constants/packaging';
import { resolvePackagingPerParcelRate } from '@/lib/services/packaging.core';

type FormInput = z.input<typeof CreatePackagingItemSchema>;

interface PackagingItemFormDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Present when editing; absent when creating. */
  item?: PackagingItemRow | null;
  createPending: boolean;
  updatePending: boolean;
  onCreate: (values: Record<string, unknown>) => void;
  onUpdate: (id: string, values: Record<string, unknown>) => void;
  /** Opens the audited stock-adjustment dialog from the read-only On Hand row. */
  onAdjustStock?: (item: PackagingItemRow) => void;
}

const UNITS: PackagingUnit[] = [...PACKAGING_UNITS];

function emptyDefaults(): FormInput {
  return {
    category: 'OTHER',
    name: '',
    sku: '',
    autoGenerateSku: true,
    unit: 'PIECE',
    quantityOnHand: 0,
    lowStockThreshold: 0,
    autoDeduct: false,
    consumptionPerParcel: undefined,
  };
}

function itemDefaults(item: PackagingItemRow): FormInput {
  return {
    category: item.category,
    name: item.name,
    sku: item.sku ?? '',
    autoGenerateSku: false,
    unit: item.unit as PackagingUnit,
    quantityOnHand: item.quantityOnHand,
    lowStockThreshold: item.lowStockThreshold,
    autoDeduct: item.autoDeduct,
    consumptionPerParcel:
      item.consumptionPerParcel != null && item.consumptionPerParcel !== ''
        ? Number(item.consumptionPerParcel)
        : undefined,
  };
}

export function PackagingItemFormDialog({
  open,
  onOpenChange,
  item,
  createPending,
  updatePending,
  onCreate,
  onUpdate,
  onAdjustStock,
}: PackagingItemFormDialogProps) {
  const isEdit = Boolean(item);
  const { data: categories } = usePackagingCategories();
  const [showCategoryEditor, setShowCategoryEditor] = useState(false);

  const form = useForm<FormInput, unknown, z.output<typeof CreatePackagingItemSchema>>({
    resolver: standardSchemaResolver(CreatePackagingItemSchema),
    defaultValues: emptyDefaults(),
  });

  useEffect(() => {
    if (!open) return;
    form.reset(item ? itemDefaults(item) : emptyDefaults());
    setShowCategoryEditor(false);
  }, [open, item, form]);

  useEffect(() => {
    // Keep the selected category valid if the list finishes loading after the
    // dialog opened (or a category was just created).
    if (!categories || categories.length === 0) return;
    const current = form.getValues('category');
    if (!categories.some((c) => c.key === current)) {
      form.setValue('category', categories[0]!.key);
    }
  }, [categories, form]);

  const unit = (form.watch('unit') ?? 'PIECE') as PackagingUnit;
  // ARGUS #1195: mirror the server rule - no unit change while stock is held.
  const unitLocked = isEdit && (item?.quantityOnHand ?? 0) > 0;
  const suffix = getPackagingUnitShortLabel(unit);
  const perParcelValue = form.watch('consumptionPerParcel');
  const perParcelRate =
    perParcelValue != null && Number.isFinite(Number(perParcelValue))
      ? resolvePackagingPerParcelRate(Number(perParcelValue))
      : null;
  const autoSku = form.watch('autoGenerateSku') ?? false;

  const onSubmit = (values: z.output<typeof CreatePackagingItemSchema>) => {
    const { autoGenerateSku, ...rest } = values;
    const payload: Record<string, unknown> = { ...rest };
    if (isEdit) {
      // Stock is read-only in edit mode (ARGUS #280); the dedicated Adjust
      // endpoint records the note/reason, so never send it through PATCH.
      delete payload.quantityOnHand;
      if (payload.consumptionPerParcel === undefined) payload.consumptionPerParcel = null;
      onUpdate(item!.id, payload);
      return;
    }
    if (payload.sku === '') delete payload.sku;
    payload.autoGenerateSku = autoGenerateSku;
    onCreate(payload);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] max-w-lg overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="font-display">
            {isEdit ? 'Edit Packaging Item' : 'Add Packaging Item'}
          </DialogTitle>
          <DialogDescription>
            {isEdit
              ? 'Update this packaging material and its per-parcel consumption.'
              : 'Create a new packaging material to track per-parcel consumption.'}
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <div className="flex flex-wrap items-center justify-between gap-2 gap-2">
                <Label>Category</Label>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="text-espresso/60 h-6 px-1.5 text-xs"
                  onClick={() => setShowCategoryEditor((v) => !v)}
                >
                  <Settings2 className="mr-1 h-3.5 w-3.5" />
                  {showCategoryEditor ? 'Done' : 'Manage'}
                </Button>
              </div>
              <Select
                value={form.watch('category') ?? ''}
                onValueChange={(v) => form.setValue('category', v, { shouldValidate: true })}
              >
                <SelectTrigger>
                  <SelectValue placeholder="Select category" />
                </SelectTrigger>
                <SelectContent>
                  {(categories ?? []).map((opt) => (
                    <SelectItem key={opt.id} value={opt.key}>
                      {opt.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label>Unit</Label>
              {/* ARGUS #1195: the server refuses a unit change while stock is
                  on hand (it would reinterpret the units); mirror that here. */}
              <Select
                value={form.watch('unit') ?? ''}
                disabled={unitLocked}
                onValueChange={(v) => form.setValue('unit', v as PackagingUnit)}
              >
                <SelectTrigger>
                  <SelectValue placeholder="Select unit" />
                </SelectTrigger>
                <SelectContent>
                  {UNITS.map((opt) => (
                    <SelectItem key={opt} value={opt}>
                      {getPackagingUnitLabel(opt)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {unitLocked ? (
                <p className="text-espresso/50 text-[11px]">
                  Unit is locked while stock is on hand. Adjust the stock to zero to change
                  it.
                </p>
              ) : null}
            </div>
          </div>

          {showCategoryEditor ? (
            <div className="border-espresso/10 bg-espresso/[0.02] rounded-lg border p-3">
              <PackagingCategoryEditor />
            </div>
          ) : null}

          <div className="space-y-1.5">
            <Label htmlFor="pkg-name">Name *</Label>
            <Input id="pkg-name" {...form.register('name')} placeholder="e.g. Polymailer M" />
            {form.formState.errors.name && (
              <p className="text-terracotta text-sm">{form.formState.errors.name.message}</p>
            )}
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="pkg-sku">SKU</Label>
            <Input
              id="pkg-sku"
              {...form.register('sku')}
              disabled={!isEdit && autoSku}
              placeholder={
                !isEdit && autoSku ? 'Auto-generated from category + name' : 'Optional SKU'
              }
            />
            {!isEdit ? (
              <label className="text-espresso flex items-center gap-2 text-sm">
                <Checkbox
                  checked={autoSku}
                  onCheckedChange={(checked) => form.setValue('autoGenerateSku', checked === true)}
                />
                Auto-generate SKU
              </label>
            ) : null}
            {/* ARGUS #1193: an over-long SKU was silently refused. */}
            {form.formState.errors.sku && (
              <p className="text-terracotta text-sm">{form.formState.errors.sku.message}</p>
            )}
          </div>

          {/* `items-end` keeps the three inputs on one baseline when a long
              unit suffix wraps one of the labels onto a second line. */}
          <div className="grid grid-cols-1 sm:grid-cols-3 items-end gap-4">
            <div className="space-y-1.5">
              <Label htmlFor={isEdit ? undefined : 'pkg-qty'}>
                On Hand{suffix ? ` (${suffix})` : ''}
              </Label>
              {isEdit ? (
                <>
                  <div className="border-espresso/10 bg-espresso/[0.03] text-espresso flex h-9 items-center rounded-md border px-3 font-mono text-sm">
                    {formatPackagingQuantity(item?.quantityOnHand ?? 0, item?.unit ?? unit)}
                  </div>
                  {onAdjustStock && item ? (
                    <Button
                      type="button"
                      variant="link"
                      className="text-espresso h-auto justify-start p-0 text-xs"
                      onClick={() => onAdjustStock(item)}
                    >
                      Adjust stock (audited)
                    </Button>
                  ) : null}
                </>
              ) : (
                <>
                  <Input
                    id="pkg-qty"
                    type="number"
                    step="1"
                    min={0}
                    {...form.register('quantityOnHand')}
                  />
                  <p className="text-espresso/40 text-[11px]">
                    Opening stock - later changes use Adjust.
                  </p>
                  {/* ARGUS #1193: a negative opening quantity used to be
                      refused silently by the resolver. */}
                  {form.formState.errors.quantityOnHand && (
                    <p className="text-terracotta text-sm">
                      {form.formState.errors.quantityOnHand.message}
                    </p>
                  )}
                </>
              )}
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="pkg-threshold">Low Stock At{suffix ? ` (${suffix})` : ''}</Label>
              <Input
                id="pkg-threshold"
                type="number"
                step="1"
                min={0}
                {...form.register('lowStockThreshold')}
              />
              {form.formState.errors.lowStockThreshold && (
                <p className="text-terracotta text-sm">
                  {form.formState.errors.lowStockThreshold.message}
                </p>
              )}
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="pkg-per-parcel">Per Parcel{suffix ? ` (${suffix})` : ''}</Label>
              <Input
                id="pkg-per-parcel"
                type="number"
                step="any"
                min={0}
                {...form.register('consumptionPerParcel', {
                  setValueAs: (v) => (v === '' || v === null ? undefined : Number(v)),
                })}
                placeholder="1"
              />
              {form.formState.errors.consumptionPerParcel && (
                <p className="text-terracotta text-sm">
                  {form.formState.errors.consumptionPerParcel.message}
                </p>
              )}
              {perParcelRate && perParcelRate.effective > 0 ? (
                <p className="text-espresso/50 text-xs">
                  Dispatch deducts {formatPackagingQuantity(perParcelRate.effective, unit)} per
                  parcel
                  {perParcelRate.rounded
                    ? ` (rounded up from ${perParcelRate.configured}).`
                    : '.'}
                </p>
              ) : null}
            </div>
          </div>

          <label className="text-espresso flex items-center gap-2 text-sm">
            <Checkbox
              checked={form.watch('autoDeduct') ?? false}
              onCheckedChange={(checked) => form.setValue('autoDeduct', checked === true)}
            />
            Auto-deduct on dispatch
          </label>

          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={createPending || updatePending}>
              {createPending || updatePending
                ? 'Saving...'
                : isEdit
                  ? 'Save Changes'
                  : 'Create Item'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
