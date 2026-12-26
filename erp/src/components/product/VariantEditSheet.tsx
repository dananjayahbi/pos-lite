'use client';

import { useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import { standardSchemaResolver } from '@hookform/resolvers/standard-schema';
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetDescription,
  SheetFooter,
} from '@/components/ui/sheet';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Wand2 } from 'lucide-react';
import { ProductImageUpload } from '@/components/product/ProductImageUpload';
import { PackSizePickerPanel } from '@/components/product/PackSizePickerPanel';
import {
  PRODUCT_FORM_OPTIONS,
} from '@/lib/constants/product-options';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  variantEditSchema,
  type VariantEditFormData,
} from '@/lib/validators/variant-edit.validators';
import { barcodeEditError, generateBarcode, isValidEan13 } from '@/lib/barcode';
import { useVariantMutation } from '@/hooks/useVariantMutation';
import { useRawMaterialUnits } from '@/hooks/useRawMaterialUnits';

// ── Types ────────────────────────────────────────────────────────────────────

interface VariantData {
  id: string;
  sku: string;
  barcode: string | null;
  form: string | null;
  packSize: string | null;
  unit?: string;
  unitName?: string;
  unitShortLabel?: string;
  unitAllowDecimal?: boolean;
  costPrice: string | number;
  retailPrice: string | number;
  wholesalePrice: string | number | null;
  lowStockThreshold: number;
  stockQuantity: number;
  imageUrls: string[];
  thumbnailImageUrls?: string[];
}

interface Props {
  isOpen: boolean;
  onClose: () => void;
  variant: VariantData | null;
  permissions: string[];
  productId: string;
}

// ── Barcode generator ────────────────────────────────────────────────────────

// Barcode generation uses the shared in-store EAN-13 generator so the wand
// always produces a value the edit validator accepts (ARGUS #154).

// ── Helpers ──────────────────────────────────────────────────────────────────

function toNum(val: string | number | null | undefined): number {
  if (val === null || val === undefined) return 0;
  const n = typeof val === 'string' ? parseFloat(val) : val;
  return isNaN(n) ? 0 : n;
}

// ── Component ────────────────────────────────────────────────────────────────

export function VariantEditSheet({
  isOpen,
  onClose,
  variant,
  permissions,
  productId,
}: Props) {
  const [showDiscardConfirm, setShowDiscardConfirm] = useState(false);
  const mutation = useVariantMutation();
  const canViewCost = permissions.includes('product:view_cost_price');
  const { data: unitsData } = useRawMaterialUnits();
  const units = (unitsData?.data ?? []).filter((unit) => unit.isActive);

  const {
    register,
    handleSubmit,
    reset,
    setValue,
    setError,
    clearErrors,
    watch,
    formState: { errors, isDirty, dirtyFields },
  } = useForm<VariantEditFormData>({
    resolver: standardSchemaResolver(variantEditSchema),
  });

  // Reset form when variant changes
  useEffect(() => {
    if (variant) {
      reset({
        sku: variant.sku,
        barcode: variant.barcode,
        form: variant.form ?? '',
        packSize: variant.packSize ?? '',
        unit: variant.unit ?? 'UNITS',
        costPrice: toNum(variant.costPrice),
        retailPrice: toNum(variant.retailPrice),
        wholesalePrice: variant.wholesalePrice != null ? toNum(variant.wholesalePrice) : null,
        lowStockThreshold: variant.lowStockThreshold,
        imageUrls: variant.imageUrls ?? [],
        thumbnailImageUrls: variant.thumbnailImageUrls ?? [],
      });
    }
    setShowDiscardConfirm(false);
  }, [variant, reset]);

  const watchedImageUrls = watch('imageUrls') ?? variant?.imageUrls ?? [];
  const watchedThumbnailUrls =
    watch('thumbnailImageUrls') ?? variant?.thumbnailImageUrls ?? [];
  const watchedRetail = watch('retailPrice');
  const watchedCost = watch('costPrice');
  const watchedUnit = watch('unit');
  const selectedUnit = units.find((unit) => unit.key === watchedUnit);
  const allowDecimal = selectedUnit?.allowDecimal ?? variant?.unitAllowDecimal ?? false;
  const retailBelowCost =
    canViewCost &&
    typeof watchedRetail === 'number' &&
    typeof watchedCost === 'number' &&
    watchedRetail > 0 &&
    watchedRetail < watchedCost;

  const handleClose = () => {
    if (isDirty) {
      setShowDiscardConfirm(true);
    } else {
      onClose();
    }
  };

  const handleDiscard = () => {
    setShowDiscardConfirm(false);
    onClose();
  };

  const onSubmit = (data: VariantEditFormData) => {
    if (!variant) return;

    // ARGUS #154: a new barcode must be a valid EAN-13, but the row's existing
    // legacy value (e.g. a 12-character code) is allowed to stay as-is when the
    // field was not changed.
    const barcodeError = barcodeEditError(data.barcode, variant.barcode);
    if (barcodeError) {
      setError('barcode', { type: 'validate', message: barcodeError });
      return;
    }

    const payload: Record<string, unknown> = {};
    const dirtyKeys = Object.keys(dirtyFields) as (keyof VariantEditFormData)[];
    for (const key of dirtyKeys) {
      payload[key] = data[key];
    }
    mutation.mutate(
      { productId, variantId: variant.id, data: payload },
      { onSuccess: () => onClose() },
    );
  };

  if (!variant) return null;

  return (
    <Sheet open={isOpen} onOpenChange={(open) => !open && handleClose()}>
      <SheetContent
        side="right"
        className="w-full sm:w-[480px] sm:max-w-[480px] flex flex-col"
        showCloseButton={false}
      >
        {/* Header */}
        <SheetHeader className="border-b border-sand/30 px-6 py-4">
          <SheetTitle className="font-display text-lg text-espresso">
            Edit Variant
          </SheetTitle>
          <SheetDescription className="font-mono text-xs text-mist-ink">
            {variant.sku}
          </SheetDescription>
        </SheetHeader>

        {/* Body */}
        <form
          id="variant-edit-form"
          onSubmit={handleSubmit(onSubmit)}
          className="flex-1 overflow-y-auto px-6 py-4 space-y-4"
        >
          {/* SKU */}
          <div className="space-y-1.5">
            <Label htmlFor="sku" className="font-body text-sm text-espresso">
              SKU
            </Label>
            <Input
              id="sku"
              className="font-mono"
              {...register('sku')}
            />
            {errors.sku && (
              <p className="text-xs text-red-600">{errors.sku.message}</p>
            )}
          </div>

          {/* Barcode */}
          <div className="space-y-1.5">
            <Label htmlFor="barcode" className="font-body text-sm text-espresso">
              Barcode
            </Label>
            <div className="flex gap-2">
              <Input
                id="barcode"
                className="font-mono flex-1"
                inputMode="numeric"
                maxLength={13}
                aria-describedby="barcode-help"
                aria-invalid={errors.barcode ? true : undefined}
                {...register('barcode', {
                  onChange: () => clearErrors('barcode'),
                })}
              />
              <Button
                type="button"
                variant="outline"
                size="icon"
                className="border-sand text-mist-ink hover:text-espresso shrink-0"
                onClick={() => setValue('barcode', generateBarcode(), { shouldDirty: true, shouldValidate: true })}
                title="Auto-generate barcode"
                aria-label="Auto-generate barcode"
              >
                <Wand2 className="h-4 w-4" />
              </Button>
            </div>
            <p id="barcode-help" className="text-xs text-mist-ink">
              In-store barcode: 13 digits in the 200 prefix range.
            </p>
            {variant.barcode && !isValidEan13(variant.barcode) && (
              <p className="text-xs text-amber-700">
                This variant has a legacy barcode. You can keep it, or replace it
                with a 13-digit EAN-13 code.
              </p>
            )}
            {errors.barcode && (
              <p className="text-xs text-red-600">{errors.barcode.message}</p>
            )}
          </div>

          {/* Form */}
          <div className="space-y-1.5">
            <Label htmlFor="form" className="font-body text-sm text-espresso">
              Form
            </Label>
            <Select
              value={watch('form') || '__none__'}
              onValueChange={(v) =>
                setValue('form', v === '__none__' ? '' : v, {
                  shouldDirty: true,
                  shouldValidate: true,
                })
              }
            >
              <SelectTrigger className="border-sand">
                <SelectValue placeholder="Select form" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="__none__">No form</SelectItem>
                {PRODUCT_FORM_OPTIONS.map((opt) => (
                  <SelectItem key={opt.value} value={opt.value}>
                    {opt.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          {/* Pack Size */}
          <div className="space-y-1.5">
            <Label className="font-body text-sm text-espresso">
              Pack Size
            </Label>
            <PackSizePickerPanel
              value={watch('packSize') ?? ''}
              onChange={(sz) => setValue('packSize', sz, { shouldDirty: true, shouldValidate: true })}
            />
          </div>

          {/* Unit */}
          <div className="space-y-1.5">
            <Label htmlFor="variant-unit" className="font-body text-sm text-espresso">
              Unit
            </Label>
            <Select
              value={watch('unit') || 'UNITS'}
              onValueChange={(value) =>
                setValue('unit', value, { shouldDirty: true, shouldValidate: true })
              }
            >
              <SelectTrigger id="variant-unit" className="border-sand">
                <SelectValue placeholder="Select unit" />
              </SelectTrigger>
              <SelectContent>
                {units.map((unit) => (
                  <SelectItem key={unit.key} value={unit.key}>
                    {unit.name} ({unit.shortLabel})
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <p className="text-[11px] text-mist-ink">
              {allowDecimal ? 'Decimal quantities allowed (e.g. 2.5 kg)' : 'Whole quantities only'}
            </p>
          </div>

          {/* Cost Price */}
          {canViewCost && (
            <div className="space-y-1.5">
              <Label htmlFor="costPrice" className="font-body text-sm text-espresso">
                Cost Price
              </Label>
              <div className="relative">
                <span className="absolute left-3 top-1/2 -translate-y-1/2 text-sm text-mist-ink">
                  Rs.
                </span>
                <Input
                  id="costPrice"
                  className="pl-10 text-right"
                  type="number"
                  step="0.01"
                  {...register('costPrice', { valueAsNumber: true })}
                />
              </div>
              {errors.costPrice && (
                <p className="text-xs text-red-600">{errors.costPrice.message}</p>
              )}
            </div>
          )}

          {/* Retail Price */}
          <div className="space-y-1.5">
            <Label htmlFor="retailPrice" className="font-body text-sm text-espresso">
              Retail Price
            </Label>
            <div className="relative">
              <span className="absolute left-3 top-1/2 -translate-y-1/2 text-sm text-mist-ink">
                Rs.
              </span>
              <Input
                id="retailPrice"
                className={`pl-10 text-right ${retailBelowCost ? 'border-orange-400 ring-1 ring-orange-400' : ''}`}
                type="number"
                step="0.01"
                {...register('retailPrice', { valueAsNumber: true })}
              />
            </div>
            {retailBelowCost && (
              <p className="text-xs text-orange-500">
                Retail price is below cost price
              </p>
            )}
            {errors.retailPrice && (
              <p className="text-xs text-red-600">{errors.retailPrice.message}</p>
            )}
          </div>

          {/* Wholesale Price */}
          <div className="space-y-1.5">
            <Label htmlFor="wholesalePrice" className="font-body text-sm text-espresso">
              Wholesale Price
            </Label>
            <div className="relative">
              <span className="absolute left-3 top-1/2 -translate-y-1/2 text-sm text-mist-ink">
                Rs.
              </span>
              <Input
                id="wholesalePrice"
                className="pl-10 text-right"
                type="number"
                step="0.01"
                {...register('wholesalePrice', { valueAsNumber: true })}
              />
            </div>
            {errors.wholesalePrice && (
              <p className="text-xs text-red-600">{errors.wholesalePrice.message}</p>
            )}
          </div>

          {/* Low Stock Threshold */}
          <div className="space-y-1.5">
            <Label htmlFor="lowStockThreshold" className="font-body text-sm text-espresso">
              Low Stock Threshold
            </Label>
            <Input
              id="lowStockThreshold"
              type="number"
              min="0"
              step={allowDecimal ? 'any' : '1'}
              {...register('lowStockThreshold', { valueAsNumber: true })}
            />
            {errors.lowStockThreshold && (
              <p className="text-xs text-red-600">{errors.lowStockThreshold.message}</p>
            )}
          </div>

          {/* Images */}
          <div className="space-y-1.5">
            <Label className="font-body text-sm text-espresso">Images</Label>
            <ProductImageUpload
              imageUrls={watchedImageUrls}
              onImagesChange={(urls) => setValue('imageUrls', urls, { shouldDirty: true })}
              thumbnailUrls={watchedThumbnailUrls}
              onThumbnailsChange={(urls) =>
                setValue('thumbnailImageUrls', urls, { shouldDirty: true })
              }
              maxImages={10}
            />
          </div>
        </form>

        {/* Footer */}
        <SheetFooter className="border-t border-sand/30 px-6 py-4">
          {showDiscardConfirm ? (
            <div className="flex w-full items-center justify-between gap-2 rounded-md bg-sand/20 px-3 py-2">
              <p className="text-xs text-espresso font-body">
                Discard unsaved changes?
              </p>
              <div className="flex gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="border-sand text-espresso"
                  onClick={() => setShowDiscardConfirm(false)}
                >
                  Keep Editing
                </Button>
                <Button
                  type="button"
                  size="sm"
                  className="bg-red-600 text-white hover:bg-red-700"
                  onClick={handleDiscard}
                >
                  Discard
                </Button>
              </div>
            </div>
          ) : (
            <div className="flex w-full justify-end gap-3">
              <Button
                type="button"
                variant="outline"
                className="border-mist text-mist-ink hover:text-espresso"
                onClick={handleClose}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                form="variant-edit-form"
                className="bg-espresso text-pearl hover:bg-espresso/90"
                disabled={mutation.isPending}
              >
                {mutation.isPending ? 'Saving…' : 'Save Changes'}
              </Button>
            </div>
          )}
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}
