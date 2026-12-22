'use client';

import React from 'react';
import { ArrowDown, ArrowUp, Plus, Trash2 } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import type { WebsiteConfigData, WebsiteProductTrustItem } from '@/types/website.types';

export const DEFAULT_PRODUCT_TRUST_ITEMS: WebsiteProductTrustItem[] = [
  { icon: 'Leaf', label: 'Authentic Ayurveda', sub: 'Sourced by {tenantName}', isActive: true },
  { icon: 'Truck', label: 'Fast Delivery', sub: 'Nationwide shipping', isActive: true },
  { icon: 'ShieldCheck', label: 'Quality Assured', sub: 'Lab-tested ingredients', isActive: true },
  { icon: 'RotateCcw', label: 'Easy Returns', sub: 'Satisfaction guaranteed', isActive: true },
];

export const TRUST_ICON_OPTIONS = [
  { value: 'Leaf', label: 'Leaf' },
  { value: 'Truck', label: 'Delivery truck' },
  { value: 'ShieldCheck', label: 'Shield check' },
  { value: 'RotateCcw', label: 'Easy returns' },
  { value: 'Heart', label: 'Heart' },
  { value: 'Package', label: 'Package' },
  { value: 'Sparkles', label: 'Sparkles' },
  { value: 'Award', label: 'Award' },
  { value: 'Clock', label: 'Clock' },
  { value: 'Droplets', label: 'Droplets' },
  { value: 'Star', label: 'Star' },
];

interface ProductPageTabProps {
  config: WebsiteConfigData;
  onChange: (updates: Partial<WebsiteConfigData>) => void;
}

export function ProductPageTab({ config, onChange }: ProductPageTabProps) {
  const storedItems = config.sections?.productPage?.trustItems;
  const items = storedItems ?? DEFAULT_PRODUCT_TRUST_ITEMS;

  function updateItems(next: WebsiteProductTrustItem[]) {
    onChange({
      sections: {
        ...config.sections,
        productPage: {
          ...(config.sections?.productPage ?? {}),
          trustItems: next,
        },
      },
    });
  }

  function updateItem(index: number, patch: Partial<WebsiteProductTrustItem>) {
    updateItems(items.map((item, i) => (i === index ? { ...item, ...patch } : item)));
  }

  function moveItem(index: number, direction: -1 | 1) {
    const target = index + direction;
    if (target < 0 || target >= items.length) return;
    const next = [...items];
    [next[index], next[target]] = [next[target]!, next[index]!];
    updateItems(next);
  }

  function removeItem(index: number) {
    updateItems(items.filter((_, i) => i !== index));
  }

  function addItem() {
    updateItems([
      ...items,
      { icon: 'Sparkles', label: 'New highlight', sub: 'Short supporting line', isActive: true },
    ]);
  }

  return (
    <div className="space-y-6">
      <div className="rounded-lg border border-cream/40 bg-cream/20 px-3 py-2">
        <h3 className="text-sm font-semibold text-espresso">Product Page</h3>
        <p className="mt-0.5 text-xs text-sand-ink">
          Edit the trust bar shown under the product information on every product page. Use{' '}
          <code className="rounded bg-white/70 px-1">{'{tenantName}'}</code> in the subtitle to
          insert the store name.
        </p>
      </div>

      <div className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div>
            <Label className="text-sm text-espresso">Trust Bar Items</Label>
            <p className="text-xs text-sand-ink">
              Shown as cards under the product details. Toggle off to hide one, or remove it
              completely.
            </p>
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={addItem}
            disabled={items.length >= 12}
            className="shrink-0 gap-1.5"
          >
            <Plus className="h-3.5 w-3.5" />
            Add item
          </Button>
        </div>

        {items.length === 0 ? (
          <p className="rounded-lg border border-dashed border-mist p-4 text-sm text-sand-ink">
            No trust bar items. The product page trust bar will be hidden until you add one.
          </p>
        ) : (
          <div className="space-y-3">
            {items.map((item, index) => (
              <div
                key={index}
                className="rounded-lg border border-mist bg-white p-3 space-y-3"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold uppercase tracking-wide text-sand-ink">
                    Item {index + 1}
                  </span>
                  <div className="flex items-center gap-1">
                    <div className="mr-2 flex items-center gap-2">
                      <Label
                        htmlFor={`trust-active-${index}`}
                        className="text-xs font-normal text-sand-ink"
                      >
                        {item.isActive ? 'Shown' : 'Hidden'}
                      </Label>
                      <Switch
                        id={`trust-active-${index}`}
                        checked={item.isActive}
                        onCheckedChange={(checked) => updateItem(index, { isActive: checked })}
                      />
                    </div>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="h-7 w-7"
                      aria-label={`Move item ${index + 1} up`}
                      disabled={index === 0}
                      onClick={() => moveItem(index, -1)}
                    >
                      <ArrowUp className="h-3.5 w-3.5" />
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="h-7 w-7"
                      aria-label={`Move item ${index + 1} down`}
                      disabled={index === items.length - 1}
                      onClick={() => moveItem(index, 1)}
                    >
                      <ArrowDown className="h-3.5 w-3.5" />
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="h-7 w-7 text-terracotta hover:text-[#9B2226]"
                      aria-label={`Remove trust item ${index + 1}`}
                      onClick={() => removeItem(index)}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                </div>

                <div className="grid gap-3 sm:grid-cols-[180px_1fr]">
                  <div className="space-y-1.5">
                    <Label htmlFor={`trust-icon-${index}`} className="text-xs text-sand-ink">
                      Icon
                    </Label>
                    <Select
                      value={item.icon}
                      onValueChange={(value) => updateItem(index, { icon: value })}
                    >
                      <SelectTrigger id={`trust-icon-${index}`} className="w-full">
                        <SelectValue placeholder="Select icon" />
                      </SelectTrigger>
                      <SelectContent>
                        {TRUST_ICON_OPTIONS.map((option) => (
                          <SelectItem key={option.value} value={option.value}>
                            {option.label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor={`trust-label-${index}`} className="text-xs text-sand-ink">
                      Title
                    </Label>
                    <Input
                      id={`trust-label-${index}`}
                      value={item.label}
                      onChange={(event) => updateItem(index, { label: event.target.value })}
                      placeholder="e.g. Fast Delivery"
                      maxLength={80}
                    />
                  </div>
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor={`trust-sub-${index}`} className="text-xs text-sand-ink">
                    Subtitle
                  </Label>
                  <Input
                    id={`trust-sub-${index}`}
                    value={item.sub}
                    onChange={(event) => updateItem(index, { sub: event.target.value })}
                    placeholder="e.g. Nationwide shipping"
                    maxLength={160}
                  />
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
