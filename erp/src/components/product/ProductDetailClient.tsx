'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  ArrowLeft,
  Pencil,
  Trash2,
  Archive,
  ArchiveRestore,
  ChevronRight,
} from 'lucide-react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { standardSchemaResolver } from '@hookform/resolvers/standard-schema';
import { z } from 'zod';
import { toast } from 'sonner';

import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Checkbox } from '@/components/ui/checkbox';
import { Textarea } from '@/components/ui/textarea';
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
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetDescription,
} from '@/components/ui/sheet';
import { ProductStatusBadge } from '@/components/inventory/ProductStatusBadge';
import { ProductDetailsCard } from '@/components/product/ProductDetailsCard';
import { VariantsTab } from '@/components/product/VariantsTab';
import { StockHistoryTab } from '@/components/product/StockHistoryTab';
import { TagInput } from '@/components/product/TagInput';
import { HealthContentFields } from '@/components/product/HealthContentFields';
import { HealthConcernMultiSelect } from '@/components/product/HealthConcernMultiSelect';
import { MainImageUpload } from '@/components/product/MainImageUpload';
import { useProduct } from '@/hooks/useProduct';
import { useCategories } from '@/hooks/useCategories';
import { useBrands } from '@/hooks/useBrands';

import { taxRuleLabel } from '@/lib/constants/product-options';
import { useTaxRates } from '@/hooks/useTaxRates';

// ── Types ────────────────────────────────────────────────────────────────────

interface ProductDetailClientProps {
  productId: string;
  permissions: string[];
}

// ── Edit schema ──────────────────────────────────────────────────────────────

const editProductSchema = z.object({
  name: z
    .string()
    .min(2, 'Product name must be at least 2 characters')
    .max(120, 'Product name must be at most 120 characters'),
  description: z.string().max(1000, 'Description must be at most 1000 characters'),
  categoryId: z.string().min(1, 'Category is required'),
  brandId: z.string(),
  tags: z.array(z.string()).max(20, 'Maximum 20 tags'),
  taxRule: z.enum(['STANDARD_VAT', 'SSCL', 'EXEMPT']),
  mainImageUrl: z.string().max(500).optional(),
  mainImageThumbnailUrl: z.string().max(500).optional(),
  activeIngredients: z.string().max(5000).optional(),
  usageInstructions: z.string().max(5000).optional(),
  healthBenefits: z.string().max(5000).optional(),
  safetyPrecautions: z.string().max(5000).optional(),
  healthConcerns: z.array(z.string().min(1)).optional(),
  productSource: z.enum(['MANUFACTURED', 'TRADED']),
  showOnPos: z.boolean(),
  showOnWebsite: z.boolean(),
  lowStockAlertsEnabled: z.boolean(),
});

type EditProductFormData = z.infer<typeof editProductSchema>;

// ── Tabs ─────────────────────────────────────────────────────────────────────

const TABS = [
  { key: 'details', label: 'Details' },
  { key: 'variants', label: 'Variants' },
  { key: 'stock-history', label: 'Stock History' },
] as const;

type TabKey = (typeof TABS)[number]['key'];

// ── Component ────────────────────────────────────────────────────────────────

export function ProductDetailClient({ productId, permissions }: ProductDetailClientProps) {
  const router = useRouter();
  const queryClient = useQueryClient();

  const { data: product, isLoading, error } = useProduct(productId);

  const [activeTab, setActiveTab] = useState<TabKey>('details');
  const [editOpen, setEditOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleteConfirmName, setDeleteConfirmName] = useState('');

  const canEdit = permissions.includes('product:edit');
  const canDelete = permissions.includes('product:delete');
  const canArchive = permissions.includes('product:archive');

  // ── Archive mutation ─────────────────────────────────────────────────────

  const archiveMutation = useMutation({
    mutationFn: async (archive: boolean) => {
      const res = await fetch(`/api/store/products/${productId}/archive`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ isArchived: archive }),
      });
      if (!res.ok) throw new Error('Failed to update archive status');
      return res.json();
    },
    onSuccess: (_data, archive) => {
      toast.success(archive ? 'Product archived' : 'Product restored');
      queryClient.invalidateQueries({ queryKey: ['product', productId] });
      queryClient.invalidateQueries({ queryKey: ['products'] });
    },
    onError: () => {
      toast.error('Failed to update archive status');
    },
  });

  // ── Delete mutation ──────────────────────────────────────────────────────

  const deleteMutation = useMutation({
    mutationFn: async () => {
      const res = await fetch(`/api/store/products/${productId}`, {
        method: 'DELETE',
      });
      if (!res.ok) {
        const json = (await res.json().catch(() => null)) as {
          error?: { message?: string };
        } | null;
        throw new Error(json?.error?.message ?? 'Failed to delete product');
      }
      return res.json();
    },
    onSuccess: () => {
      toast.success('Product deleted');
      queryClient.invalidateQueries({ queryKey: ['products'] });
      router.push('/inventory');
    },
    onError: (error) => {
      toast.error(error instanceof Error ? error.message : 'Failed to delete product');
    },
  });

  // ── Loading state ────────────────────────────────────────────────────────

  if (isLoading) {
    return (
      <div className="space-y-6 p-6 md:p-8">
        <div className="flex items-center gap-2 text-sm text-mist-ink">
          <Skeleton className="h-4 w-16" />
          <Skeleton className="h-4 w-32" />
        </div>
        <Skeleton className="h-8 w-64" />
        <div className="flex gap-2">
          <Skeleton className="h-6 w-20 rounded-full" />
          <Skeleton className="h-6 w-16 rounded-full" />
        </div>
        <div className="flex gap-2">
          {TABS.map((t) => (
            <Skeleton key={t.key} className="h-9 w-24 rounded-lg" />
          ))}
        </div>
        <Skeleton className="h-64 w-full rounded-lg" />
      </div>
    );
  }

  // ── Error state ──────────────────────────────────────────────────────────

  if (error || !product) {
    return (
      <div className="flex flex-col items-center justify-center py-20 p-6 md:p-8">
        <p className="font-body text-lg text-espresso">Product not found</p>
        <Button asChild variant="outline" className="mt-4 border-sand text-espresso">
          <Link href="/inventory">
            <ArrowLeft className="mr-2 h-4 w-4" />
            Back to Inventory
          </Link>
        </Button>
      </div>
    );
  }

  return (
    <div className="space-y-6 p-6 md:p-8">
      {/* Breadcrumb */}
      <nav className="flex items-center gap-1 text-sm font-body">
        <Link href="/inventory" className="text-mist-ink hover:text-espresso transition-colors">
          Inventory
        </Link>
        <ChevronRight className="h-4 w-4 text-mist-ink" />
        <span className="text-espresso font-medium truncate max-w-[200px]">{product.name}</span>
      </nav>

      {/* Header */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="space-y-2">
          <h1 className="font-display text-2xl font-semibold text-espresso sm:text-3xl">
            {product.name}
          </h1>
          <div className="flex flex-wrap items-center gap-2">
            {product.category && (
              <span className="inline-flex items-center rounded-full bg-sand/20 px-2.5 py-0.5 text-xs font-medium text-espresso">
                {product.category.name}
              </span>
            )}
            {product.brand && (
              <span className="inline-flex items-center rounded-full bg-mist/20 px-2.5 py-0.5 text-xs font-medium text-espresso">
                {product.brand.name}
              </span>
            )}
            <ProductStatusBadge
              isArchived={product.isArchived}
              showOnPos={product.showOnPos}
              showOnWebsite={product.showOnWebsite}
              lowStockAlertsEnabled={product.lowStockAlertsEnabled}
              variants={product.variants ?? []}
            />
          </div>
        </div>

        {/* Actions */}
        <div className="flex flex-wrap items-center gap-2">
          {canArchive && (
            <Button
              variant="outline"
              size="sm"
              className="border-sand text-espresso"
              onClick={() => archiveMutation.mutate(!product.isArchived)}
              disabled={archiveMutation.isPending}
            >
              {product.isArchived ? (
                <>
                  <ArchiveRestore className="mr-1.5 h-4 w-4" />
                  Restore
                </>
              ) : (
                <>
                  <Archive className="mr-1.5 h-4 w-4" />
                  Archive
                </>
              )}
            </Button>
          )}
          {canEdit && (
            <Button
              variant="outline"
              size="sm"
              className="border-sand text-espresso"
              onClick={() => setEditOpen(true)}
            >
              <Pencil className="mr-1.5 h-4 w-4" />
              Edit
            </Button>
          )}
          {canDelete && (
            <Button
              variant="outline"
              size="sm"
              className="border-red-300 text-red-700 hover:bg-red-50"
              onClick={() => {
                setDeleteConfirmName('');
                setDeleteOpen(true);
              }}
            >
              <Trash2 className="mr-1.5 h-4 w-4" />
              Delete
            </Button>
          )}
        </div>
      </div>

      {/* Tabs */}
      <Tabs
        value={activeTab}
        onValueChange={(value) => setActiveTab(value as TabKey)}
        className="gap-0"
      >
        <TabsList>
          {TABS.map((tab) => (
            <TabsTrigger key={tab.key} value={tab.key} className="font-body px-3">
              {tab.label}
            </TabsTrigger>
          ))}
        </TabsList>
      </Tabs>

      {/* Tab content */}
      {activeTab === 'details' && <ProductDetailsCard product={product} variants={product.variants ?? []} />}
      {activeTab === 'variants' && (
        <VariantsTab
          productId={productId}
          variants={product.variants ?? []}
          permissions={permissions}
          productName={product.name ?? ''}
          brandName={product.brand?.name ?? null}
          taxRule={(product.taxRule as string | null | undefined) ?? null}
        />
      )}
      {activeTab === 'stock-history' && (
        <StockHistoryTab productId={productId} />
      )}

      {/* Edit Sheet */}
      {canEdit && (
        <EditProductSheet
          open={editOpen}
          onOpenChange={setEditOpen}
          product={product}
          productId={productId}
        />
      )}

      {/* Delete Dialog */}
      <Dialog open={deleteOpen} onOpenChange={setDeleteOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle className="font-display text-espresso">Delete Product</DialogTitle>
            <DialogDescription className="font-body text-mist-ink">
              This hides <strong className="text-espresso">{product.name}</strong> from the catalog;
              it can be restored from the Deleted filter. A product with stock on hand cannot be
              deleted - adjust the stock to zero or archive it first. Type the product name to
              confirm.
            </DialogDescription>
          </DialogHeader>
          <Input
            value={deleteConfirmName}
            onChange={(e) => setDeleteConfirmName(e.target.value)}
            placeholder="Type product name to confirm"
            className="border-sand"
          />
          <DialogFooter>
            <Button
              variant="outline"
              className="border-sand text-espresso"
              onClick={() => setDeleteOpen(false)}
            >
              Cancel
            </Button>
            <Button
              className="bg-red-600 text-white hover:bg-red-700"
              disabled={deleteConfirmName !== product.name || deleteMutation.isPending}
              onClick={() => deleteMutation.mutate()}
            >
              {deleteMutation.isPending ? 'Deleting…' : 'Delete Product'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

// ── Edit Product Sheet ───────────────────────────────────────────────────────

interface EditProductSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  product: Record<string, unknown>;
  productId: string;
}

function EditProductSheet({ open, onOpenChange, product, productId }: EditProductSheetProps) {
  const queryClient = useQueryClient();
  const { data: categoriesData } = useCategories();
  const { data: brandsData } = useBrands();
  const { data: taxRates } = useTaxRates();

  const categories = categoriesData?.data ?? [];
  const brands = brandsData?.data ?? [];

  const form = useForm<EditProductFormData>({
    resolver: standardSchemaResolver(editProductSchema),
    values: {
      name: (product.name as string) ?? '',
      description: (product.description as string) ?? '',
      categoryId: (product.categoryId as string) ?? '',
      brandId: (product.brandId as string) ?? '',
      tags: (product.tags as string[]) ?? [],
      taxRule: (product.taxRule as EditProductFormData['taxRule']) ?? 'STANDARD_VAT',
      mainImageUrl: (product.mainImageUrl as string) ?? '',
      mainImageThumbnailUrl: (product.mainImageThumbnailUrl as string) ?? '',
      activeIngredients: (product.activeIngredients as string) ?? '',
      usageInstructions: (product.usageInstructions as string) ?? '',
      healthBenefits: (product.healthBenefits as string) ?? '',
      safetyPrecautions: (product.safetyPrecautions as string) ?? '',
      healthConcerns: (product.healthConcerns as string[] | undefined) ?? [],
      productSource: (product.productSource as EditProductFormData['productSource']) ?? 'MANUFACTURED',
      showOnPos: (product.showOnPos as boolean | undefined) ?? true,
      showOnWebsite: (product.showOnWebsite as boolean | undefined) ?? true,
      lowStockAlertsEnabled: (product.lowStockAlertsEnabled as boolean | undefined) ?? true,
    },
  });

  const updateMutation = useMutation({
    mutationFn: async (data: EditProductFormData) => {
      const res = await fetch(`/api/store/products/${productId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data),
      });
      if (!res.ok) {
        const json = await res.json().catch(() => null);
        throw new Error(json?.error?.message || 'Failed to update product');
      }
      return res.json();
    },
    onSuccess: () => {
      toast.success('Product updated');
      queryClient.invalidateQueries({ queryKey: ['product', productId] });
      queryClient.invalidateQueries({ queryKey: ['products'] });
      onOpenChange(false);
    },
    onError: (err: Error) => {
      toast.error(err.message);
    },
  });

  const onSubmit = form.handleSubmit((data) => updateMutation.mutate(data));

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="right" className="w-full sm:max-w-lg overflow-y-auto">
        <SheetHeader>
          <SheetTitle className="font-display text-espresso">Edit Product</SheetTitle>
          <SheetDescription className="font-body text-mist-ink">
            Update product information
          </SheetDescription>
        </SheetHeader>

        <form onSubmit={onSubmit} className="space-y-5 p-4">
          {/* Main Image */}
          <div className="space-y-1.5">
            <Label className="font-body text-sm text-espresso">Main Image</Label>
            <MainImageUpload
              value={form.watch('mainImageUrl') ?? ''}
              onChange={(url) => form.setValue('mainImageUrl', url, { shouldDirty: true })}
              thumbnailValue={form.watch('mainImageThumbnailUrl') ?? ''}
              onThumbnailChange={(url) =>
                form.setValue('mainImageThumbnailUrl', url, { shouldDirty: true })
              }
            />
          </div>

          {/* Name */}
          <div className="space-y-1.5">
            <Label htmlFor="edit-name" className="font-body text-sm text-espresso">
              Name
            </Label>
            <Input
              id="edit-name"
              {...form.register('name')}
              className="border-sand"
            />
            {form.formState.errors.name && (
              <p className="text-xs text-red-600">{form.formState.errors.name.message}</p>
            )}
          </div>

          {/* Description */}
          <div className="space-y-1.5">
            <Label htmlFor="edit-desc" className="font-body text-sm text-espresso">
              Description
            </Label>
            <Textarea
              id="edit-desc"
              {...form.register('description')}
              rows={3}
              className="border-sand"
            />
            {form.formState.errors.description && (
              <p className="text-xs text-red-600">{form.formState.errors.description.message}</p>
            )}
          </div>

          {/* Health information */}
          <HealthContentFields register={form.register} />

          {/* Health Concerns */}
          <HealthConcernMultiSelect
            value={form.watch('healthConcerns') ?? []}
            onChange={(v) =>
              form.setValue('healthConcerns', v, { shouldDirty: true })
            }
          />

          {/* Category */}
          <div className="space-y-1.5">
            <Label className="font-body text-sm text-espresso">Category</Label>
            <Select
              value={form.watch('categoryId')}
              onValueChange={(v) => form.setValue('categoryId', v, { shouldValidate: true })}
            >
              <SelectTrigger className="border-sand">
                <SelectValue placeholder="Select category" />
              </SelectTrigger>
              <SelectContent>
                {categories.map((c) => (
                  <SelectItem key={c.id} value={c.id}>
                    {c.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {form.formState.errors.categoryId && (
              <p className="text-xs text-red-600">{form.formState.errors.categoryId.message}</p>
            )}
          </div>

          {/* Brand */}
          <div className="space-y-1.5">
            <Label className="font-body text-sm text-espresso">Brand</Label>
            <Select
              value={form.watch('brandId') || '__none__'}
              onValueChange={(v) =>
                form.setValue('brandId', v === '__none__' ? '' : v, { shouldValidate: true })
              }
            >
              <SelectTrigger className="border-sand">
                <SelectValue placeholder="Select brand (optional)" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="__none__">No brand</SelectItem>
                {brands.map((b) => (
                  <SelectItem key={b.id} value={b.id}>
                    {b.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          {/* Tax Rule */}
          <div className="space-y-1.5">
            <Label className="font-body text-sm text-espresso">Tax Rule</Label>
            <Select
              value={form.watch('taxRule')}
              onValueChange={(v) =>
                form.setValue('taxRule', v as EditProductFormData['taxRule'], { shouldValidate: true })
              }
            >
              <SelectTrigger className="border-sand">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="STANDARD_VAT">{taxRuleLabel('STANDARD_VAT', taxRates)}</SelectItem>
                <SelectItem value="SSCL">{taxRuleLabel('SSCL', taxRates)}</SelectItem>
                <SelectItem value="EXEMPT">{taxRuleLabel('EXEMPT', taxRates)}</SelectItem>
              </SelectContent>
            </Select>
          </div>

          {/* Product Source */}
          <div className="space-y-1.5">
            <Label className="font-body text-sm text-espresso">Product Source</Label>
            <Select
              value={form.watch('productSource')}
              onValueChange={(v) =>
                form.setValue('productSource', v as EditProductFormData['productSource'], { shouldValidate: true })
              }
            >
              <SelectTrigger className="border-sand">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="MANUFACTURED">Manufactured</SelectItem>
                <SelectItem value="TRADED">Traded</SelectItem>
              </SelectContent>
            </Select>
            <p className="text-xs text-mist-ink">
              Manufactured goods are eligible for Bill of Materials &amp;
              production; traded goods are resold as-is.
            </p>
          </div>

          {/* Visibility & alerts */}
          <div className="space-y-3 rounded-lg border border-sand p-3">
            <Label className="font-body text-sm text-espresso">
              Visibility &amp; Alerts
            </Label>
            <label className="flex items-start gap-2.5 cursor-pointer">
              <Checkbox
                checked={form.watch('showOnPos')}
                onCheckedChange={(checked) =>
                  form.setValue('showOnPos', checked === true, { shouldDirty: true })
                }
              />
              <span className="font-body text-sm text-espresso">
                Show on POS
                <span className="block text-xs text-mist-ink">
                  Available in POS and Record Sale.
                </span>
              </span>
            </label>
            <label className="flex items-start gap-2.5 cursor-pointer">
              <Checkbox
                checked={form.watch('showOnWebsite')}
                onCheckedChange={(checked) =>
                  form.setValue('showOnWebsite', checked === true, { shouldDirty: true })
                }
              />
              <span className="font-body text-sm text-espresso">
                Show on Website
                <span className="block text-xs text-mist-ink">
                  Show this product in the online store.
                </span>
              </span>
            </label>
            <label className="flex items-start gap-2.5 cursor-pointer">
              <Checkbox
                checked={form.watch('lowStockAlertsEnabled')}
                onCheckedChange={(checked) =>
                  form.setValue('lowStockAlertsEnabled', checked === true, { shouldDirty: true })
                }
              />
              <span className="font-body text-sm text-espresso">
                Include in low-stock alerts
                <span className="block text-xs text-mist-ink">
                  Turn off to keep this product out of low-stock counts and notifications.
                </span>
              </span>
            </label>
          </div>

          {/* Tags */}
          <div className="space-y-1.5">
            <Label className="font-body text-sm text-espresso">Tags</Label>
            <TagInput
              value={form.watch('tags')}
              onChange={(tags) => form.setValue('tags', tags, { shouldValidate: true })}
            />
            {form.formState.errors.tags && (
              <p className="text-xs text-red-600">{form.formState.errors.tags.message}</p>
            )}
          </div>

          {/* Submit */}
          <div className="flex justify-end gap-2 pt-2">
            <Button
              type="button"
              variant="outline"
              className="border-sand text-espresso"
              onClick={() => onOpenChange(false)}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              className="bg-espresso text-pearl hover:bg-espresso/90"
              disabled={updateMutation.isPending}
            >
              {updateMutation.isPending ? 'Saving…' : 'Save Changes'}
            </Button>
          </div>
        </form>
      </SheetContent>
    </Sheet>
  );
}
