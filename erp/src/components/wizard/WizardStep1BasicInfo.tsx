'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { useForm, Controller } from 'react-hook-form';
import { standardSchemaResolver } from '@hookform/resolvers/standard-schema';
import { useQueryClient } from '@tanstack/react-query';
import { Plus, ArrowRight } from 'lucide-react';
import { z } from 'zod';

import { useProductWizardStore } from '@/stores/productWizardStore';
import { useCategories } from '@/hooks/useCategories';
import { useBrands } from '@/hooks/useBrands';
import { TAX_RULE, TAX_RULE_OPTIONS, taxRuleLabel } from '@/lib/constants/product-options';
import { PRODUCT_SOURCE_OPTIONS } from '@/lib/constants/product-options';
import { useTaxRates } from '@/hooks/useTaxRates';
import { productStep1Schema } from '@/lib/validators/product-wizard.validators';

// The schema uses `.default([])` on `healthConcerns`, so its INPUT type (which
// the standard-schema resolver is keyed on) has that field optional while the
// OUTPUT type (`ProductStep1FormData`) has it required. RHF's field-values type
// must match the resolver, so we drive the form off the input type.
type ProductStep1FormInput = z.input<typeof productStep1Schema>;

import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Checkbox } from '@/components/ui/checkbox';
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
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { TagInput } from '@/components/product/TagInput';
import { MainImageUpload } from '@/components/product/MainImageUpload';
import { HealthContentFields } from '@/components/product/HealthContentFields';
import { HealthConcernMultiSelect } from '@/components/product/HealthConcernMultiSelect';

export function WizardStep1BasicInfo() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { data: taxRates } = useTaxRates();
  const { step1Data, setStep1Data, goToStep, resetWizard } =
    useProductWizardStore();

  const { data: categoriesRes, isLoading: categoriesLoading } = useCategories();
  const { data: brandsRes, isLoading: brandsLoading } = useBrands();

  const categories = categoriesRes?.data ?? [];
  const brands = brandsRes?.data ?? [];

  const [categoryDialogOpen, setCategoryDialogOpen] = useState(false);
  const [newCategoryName, setNewCategoryName] = useState('');
  const [categoryCreating, setCategoryCreating] = useState(false);

  const [brandDialogOpen, setBrandDialogOpen] = useState(false);
  const [newBrandName, setNewBrandName] = useState('');
  const [brandCreating, setBrandCreating] = useState(false);

  // New products default to Exempt VAT; only reuse a stored rule when it is
  // a known value so stale/partial wizard data can never fall back to Standard VAT.
  const initialTaxRule =
    step1Data && TAX_RULE_OPTIONS.some((opt) => opt.value === step1Data.taxRule)
      ? step1Data.taxRule
      : TAX_RULE.EXEMPT;

  const {
    register,
    handleSubmit,
    control,
    watch,
    setValue,
    formState: { errors },
  } = useForm<ProductStep1FormInput>({
    resolver: standardSchemaResolver(productStep1Schema),
    defaultValues: step1Data
      ? {
          name: step1Data.name,
          description: step1Data.description,
          categoryId: step1Data.categoryId,
          brandId: step1Data.brandId,
          tags: step1Data.tags,
          taxRule: initialTaxRule,
          mainImageUrl: step1Data.mainImageUrl,
          mainImageThumbnailUrl: step1Data.mainImageThumbnailUrl ?? '',
          activeIngredients: step1Data.activeIngredients,
          usageInstructions: step1Data.usageInstructions,
          healthBenefits: step1Data.healthBenefits,
          safetyPrecautions: step1Data.safetyPrecautions,
          productSource: step1Data.productSource,
          showOnPos: step1Data.showOnPos,
          showOnWebsite: step1Data.showOnWebsite,
          lowStockAlertsEnabled: step1Data.lowStockAlertsEnabled,
          healthConcerns:
            step1Data.healthConcerns as unknown as ProductStep1FormInput['healthConcerns'],
        }
      : {
          name: '',
          description: '',
          categoryId: '',
          brandId: '',
          tags: [],
          taxRule: initialTaxRule,
          mainImageUrl: '',
          mainImageThumbnailUrl: '',
          activeIngredients: '',
          usageInstructions: '',
          healthBenefits: '',
          safetyPrecautions: '',
          productSource: 'MANUFACTURED',
          showOnPos: true,
          showOnWebsite: true,
          lowStockAlertsEnabled: true,
          healthConcerns: [],
        },
  });

  const watchedDescription = watch('description') ?? '';

  const onSubmit = (data: ProductStep1FormInput) => {
    setStep1Data({
      name: data.name,
      description: data.description ?? '',
      categoryId: data.categoryId,
      brandId: data.brandId ?? '',
      tags: data.tags,
      taxRule: data.taxRule,
      mainImageUrl: data.mainImageUrl ?? '',
      mainImageThumbnailUrl: data.mainImageThumbnailUrl ?? '',
      activeIngredients: data.activeIngredients ?? '',
      usageInstructions: data.usageInstructions ?? '',
      healthBenefits: data.healthBenefits ?? '',
      safetyPrecautions: data.safetyPrecautions ?? '',
      productSource: data.productSource ?? 'MANUFACTURED',
      showOnPos: data.showOnPos ?? true,
      showOnWebsite: data.showOnWebsite ?? true,
      lowStockAlertsEnabled: data.lowStockAlertsEnabled ?? true,
      healthConcerns: data.healthConcerns ?? [],
    });
    goToStep(2);
  };

  const handleCancel = () => {
    resetWizard();
    router.push('/inventory');
  };

  const handleCreateCategory = async () => {
    const trimmed = newCategoryName.trim();
    if (!trimmed) return;
    setCategoryCreating(true);
    try {
      const res = await fetch('/api/store/categories', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: trimmed }),
      });
      if (!res.ok) throw new Error('Failed to create category');
      const json = await res.json();
      await queryClient.invalidateQueries({ queryKey: ['categories'] });
      if (json.data?.id) {
        setValue('categoryId', json.data.id, { shouldValidate: true });
      }
      setNewCategoryName('');
      setCategoryDialogOpen(false);
    } catch {
      // silently fail — user can retry
    } finally {
      setCategoryCreating(false);
    }
  };

  const handleCreateBrand = async () => {
    const trimmed = newBrandName.trim();
    if (!trimmed) return;
    setBrandCreating(true);
    try {
      const res = await fetch('/api/store/brands', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: trimmed }),
      });
      if (!res.ok) throw new Error('Failed to create brand');
      const json = await res.json();
      await queryClient.invalidateQueries({ queryKey: ['brands'] });
      if (json.data?.id) {
        setValue('brandId', json.data.id, { shouldValidate: true });
      }
      setNewBrandName('');
      setBrandDialogOpen(false);
    } catch {
      // silently fail — user can retry
    } finally {
      setBrandCreating(false);
    }
  };

  return (
    <form onSubmit={handleSubmit(onSubmit)} className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-display text-2xl text-espresso">Basic Information</h2>
        <Button type="button" variant="ghost" size="sm" onClick={handleCancel}>
          Cancel
        </Button>
      </div>

      {/* Product Name */}
      <div className="space-y-2">
        <Label htmlFor="name" className="font-body text-espresso">
          Product Name
        </Label>
        <Input
          id="name"
          placeholder="e.g. Ashwagandha Powder"
          className="font-body"
          {...register('name')}
        />
        {errors.name && (
          <p className="text-sm text-red-600">{errors.name.message}</p>
        )}
      </div>

      {/* Description */}
      <div className="space-y-2">
        <Label htmlFor="description" className="font-body text-espresso">
          Description
        </Label>
        <Textarea
          id="description"
          placeholder="Describe the product - uses, ingredients, benefits…"
          className="font-body min-h-[100px]"
          {...register('description')}
        />
        <p className="text-xs text-mist-ink text-right">
          {watchedDescription.length}/1000
        </p>
        {errors.description && (
          <p className="text-sm text-red-600">{errors.description.message}</p>
        )}
      </div>

      {/* Product Source */}
      <div className="space-y-2">
        <Label className="font-body text-espresso">Product Source</Label>
        <Controller
          control={control}
          name="productSource"
          render={({ field }) => (
            <Select
              value={field.value ?? 'MANUFACTURED'}
              onValueChange={field.onChange}
            >
              <SelectTrigger className="w-full font-body">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {PRODUCT_SOURCE_OPTIONS.map((opt) => (
                  <SelectItem key={opt.value} value={opt.value}>
                    {opt.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
        />
        <p className="text-xs text-mist-ink">
          Manufactured goods can be assigned a Bill of Materials and produced
          in-house; traded goods are resold as-is through purchase/receipt.
        </p>
        {errors.productSource && (
          <p className="text-sm text-red-600">{errors.productSource.message}</p>
        )}
      </div>

      {/* Visibility & alerts */}
      <div className="space-y-3 rounded-lg border border-mist p-4">
        <div>
          <p className="font-body text-sm font-medium text-espresso">
            Visibility &amp; Alerts
          </p>
          <p className="text-xs text-mist-ink">
            Choose where this product appears and whether it triggers low-stock alerts.
          </p>
        </div>
        <Controller
          control={control}
          name="showOnPos"
          render={({ field }) => (
            <label className="flex items-start gap-2.5 cursor-pointer">
              <Checkbox
                checked={field.value ?? true}
                onCheckedChange={(checked) => field.onChange(checked === true)}
              />
              <span className="font-body text-sm text-espresso">
                Show on POS
                <span className="block text-xs text-mist-ink">
                  Available in POS and Record Sale. Turn off for products sold only elsewhere.
                </span>
              </span>
            </label>
          )}
        />
        <Controller
          control={control}
          name="showOnWebsite"
          render={({ field }) => (
            <label className="flex items-start gap-2.5 cursor-pointer">
              <Checkbox
                checked={field.value ?? true}
                onCheckedChange={(checked) => field.onChange(checked === true)}
              />
              <span className="font-body text-sm text-espresso">
                Show on Website
                <span className="block text-xs text-mist-ink">
                  Show this product in the online store. Turn off for bulk items.
                </span>
              </span>
            </label>
          )}
        />
        <Controller
          control={control}
          name="lowStockAlertsEnabled"
          render={({ field }) => (
            <label className="flex items-start gap-2.5 cursor-pointer">
              <Checkbox
                checked={field.value ?? true}
                onCheckedChange={(checked) => field.onChange(checked === true)}
              />
              <span className="font-body text-sm text-espresso">
                Include in low-stock alerts
                <span className="block text-xs text-mist-ink">
                  Turn off to keep this product out of low-stock counts, pages and notifications.
                </span>
              </span>
            </label>
          )}
        />
      </div>

      {/* Health Information */}
      <HealthContentFields register={register} />

      {/* Health Concerns */}
      <HealthConcernMultiSelect
        value={watch('healthConcerns') ?? []}
        onChange={(v) => setValue('healthConcerns', v, { shouldDirty: true })}
      />

      {/* Category */}
      <div className="space-y-2">
        <Label className="font-body text-espresso">Category</Label>
        <Controller
          control={control}
          name="categoryId"
          render={({ field }) => (
            <Select
              value={field.value}
              onValueChange={field.onChange}
              disabled={categoriesLoading}
            >
              <SelectTrigger className="w-full font-body">
                <SelectValue
                  placeholder={
                    categoriesLoading ? 'Loading…' : 'Select a category'
                  }
                />
              </SelectTrigger>
              <SelectContent>
                {categories.map((cat) => (
                  <SelectItem key={cat.id} value={cat.id}>
                    {cat.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
        />
        {errors.categoryId && (
          <p className="text-sm text-red-600">{errors.categoryId.message}</p>
        )}
        <Dialog open={categoryDialogOpen} onOpenChange={setCategoryDialogOpen}>
          <DialogTrigger asChild>
            <button
              type="button"
              className="inline-flex items-center gap-1 text-sm text-terracotta hover:underline"
            >
              <Plus className="h-3.5 w-3.5" /> Create new category
            </button>
          </DialogTrigger>
          <DialogContent className="sm:max-w-[400px]">
            <DialogHeader>
              <DialogTitle className="font-display text-espresso">
                New Category
              </DialogTitle>
            </DialogHeader>
            <div className="space-y-4 pt-2">
              <Input
                value={newCategoryName}
                onChange={(e) => setNewCategoryName(e.target.value)}
                placeholder="e.g. Hair Care"
                className="font-body"
              />
              <Button
                type="button"
                onClick={handleCreateCategory}
                disabled={categoryCreating || !newCategoryName.trim()}
                className="w-full bg-espresso text-pearl hover:bg-espresso/90"
              >
                {categoryCreating ? 'Creating…' : 'Save Category'}
              </Button>
            </div>
          </DialogContent>
        </Dialog>
      </div>

      {/* Brand */}
      <div className="space-y-2">
        <Label className="font-body text-espresso">Brand (optional)</Label>
        <Controller
          control={control}
          name="brandId"
          render={({ field }) => (
            <Select
              {...(field.value !== undefined ? { value: field.value } : {})}
              onValueChange={field.onChange}
              disabled={brandsLoading}
            >
              <SelectTrigger className="w-full font-body">
                <SelectValue
                  placeholder={brandsLoading ? 'Loading…' : 'Select a brand'}
                />
              </SelectTrigger>
              <SelectContent>
                {brands.map((brand) => (
                  <SelectItem key={brand.id} value={brand.id}>
                    {brand.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
        />
        {errors.brandId && (
          <p className="text-sm text-red-600">{errors.brandId.message}</p>
        )}
        <Dialog open={brandDialogOpen} onOpenChange={setBrandDialogOpen}>
          <DialogTrigger asChild>
            <button
              type="button"
              className="inline-flex items-center gap-1 text-sm text-terracotta hover:underline"
            >
              <Plus className="h-3.5 w-3.5" /> Create new brand
            </button>
          </DialogTrigger>
          <DialogContent className="sm:max-w-[400px]">
            <DialogHeader>
              <DialogTitle className="font-display text-espresso">
                New Brand
              </DialogTitle>
            </DialogHeader>
            <div className="space-y-4 pt-2">
              <Input
                value={newBrandName}
                onChange={(e) => setNewBrandName(e.target.value)}
                placeholder="Brand name"
                className="font-body"
              />
              <Button
                type="button"
                onClick={handleCreateBrand}
                disabled={brandCreating || !newBrandName.trim()}
                className="w-full bg-espresso text-pearl hover:bg-espresso/90"
              >
                {brandCreating ? 'Creating…' : 'Save Brand'}
              </Button>
            </div>
          </DialogContent>
        </Dialog>
      </div>

      {/* Tags */}
      <div className="space-y-2">
        <Label className="font-body text-espresso">Tags</Label>
        <Controller
          control={control}
          name="tags"
          render={({ field }) => (
            <TagInput value={field.value ?? []} onChange={field.onChange} />
          )}
        />
        {errors.tags && (
          <p className="text-sm text-red-600">{errors.tags.message}</p>
        )}
      </div>

      {/* Tax Rule */}
      <div className="space-y-2">
        <Label className="font-body text-espresso">Tax Rule</Label>
        <Controller
          control={control}
          name="taxRule"
          render={({ field }) => (
            <Select value={field.value} onValueChange={field.onChange}>
              <SelectTrigger className="w-full font-body">
                <SelectValue placeholder="Select tax rule" />
              </SelectTrigger>
              <SelectContent>
                {TAX_RULE_OPTIONS.map((opt) => (
                  <SelectItem key={opt.value} value={opt.value}>
                    {taxRuleLabel(opt.value, taxRates)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
        />
        {errors.taxRule && (
          <p className="text-sm text-red-600">{errors.taxRule.message}</p>
        )}
      </div>

      {/* Main Image */}
      <div className="space-y-2">
        <p className="text-sm font-medium text-espresso">
          Main Image{' '}
          <span className="text-xs font-normal text-mist-ink">(optional)</span>
        </p>
        <p className="text-xs text-mist-ink">
          A single representative image shown on storefront product cards. You
          can still add separate images to each variant.
        </p>
        <Controller
          control={control}
          name="mainImageUrl"
          render={({ field }) => (
            <MainImageUpload
              value={field.value ?? ''}
              onChange={field.onChange}
              thumbnailValue={watch('mainImageThumbnailUrl') ?? ''}
              onThumbnailChange={(url) =>
                setValue('mainImageThumbnailUrl', url, { shouldDirty: true })
              }
            />
          )}
        />
        {errors.mainImageUrl && (
          <p className="text-sm text-red-600">{errors.mainImageUrl.message}</p>
        )}
      </div>

      <div className="flex justify-end pt-4 border-t border-mist">
        <Button type="submit" className="gap-1.5 bg-espresso text-pearl hover:bg-espresso/90">
          Next: Variants
          <ArrowRight className="h-4 w-4" />
        </Button>
      </div>
    </form>
  );
}