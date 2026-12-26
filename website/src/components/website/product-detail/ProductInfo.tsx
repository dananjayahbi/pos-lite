'use client';

import React, { useState } from 'react';
import type { PublicProduct, PublicProductVariant, WebsiteProductTrustItem } from '@/types/website.types';
import { formatLKR } from '@/lib/utils';
import { formatQuantityWithUnit } from '@/lib/quantity';
import { useCartStore, selectLineQuantity } from '@/stores/cartStore';
import { AddToCartButton } from '@/components/website/cart/AddToCartButton';
import { QuantityStepper } from '@/components/website/cart/QuantityStepper';
import { ProductConcerns } from '@/components/website/product-detail/ProductConcerns';
import { ProductTrustBar } from '@/components/website/product-detail/ProductTrustBar';

interface ProductInfoProps {
  product: PublicProduct;
  tenantSlug: string;
  /** Controlled selected variant id (lifted to the parent for cross-sync). */
  selectedVariantId?: string | undefined;
  /** Called when the visitor selects a variant through the UI. */
  onVariantChange?: (variant: PublicProductVariant | undefined) => void;
  /** Tenant display name (used in the trust bar). */
  tenantName?: string | undefined;
  /** Trust bar items configured in Website CMS → Product Page. */
  trustItems?: WebsiteProductTrustItem[] | undefined;
}

/**
 * Product name, price, variant selector, quantity picker, and add-to-cart CTA.
 */
export function ProductInfo({
  product,
  tenantSlug,
  selectedVariantId,
  onVariantChange,
  tenantName,
  trustItems,
}: ProductInfoProps) {
  const variants = product.variants ?? [];
  const selected =
    variants.find((v) => v.id === selectedVariantId) ??
    product.primaryVariant ??
    variants[0];

  const price = selected?.retailPrice ?? variants[0]?.retailPrice ?? 0;
  const inStock = (selected?.stockQuantity ?? 0) > 0;
  const currentQtyInCart = useCartStore(
    selected
      ? selectLineQuantity(tenantSlug, selected.id)
      : () => 0,
  );
  const [qty, setQty] = useState(1);
  const allowDecimal = selected?.unitAllowDecimal === true;

  const handleSelect = (v: PublicProductVariant) => {
    if (v.id !== selected?.id) setQty(1);
    onVariantChange?.(v);
  };

  return (
    <div className="flex flex-col gap-6">
      {/* Title */}
      <div>
        <h1
          className="text-2xl md:text-3xl font-medium text-white"
          style={{ fontFamily: 'var(--font-serif), serif' }}
        >
          {product.name}
        </h1>
        {(product.tags ?? []).length > 0 && (
          <div className="mt-2 flex flex-wrap gap-1">
            {(product.tags ?? []).map((tag) => (
              <span
                key={tag}
                className="inline-block rounded-full border border-white/10 bg-[#082017] px-2.5 py-0.5 text-xs text-[#cbd5e1]"
              >
                {tag}
              </span>
            ))}
          </div>
        )}
      </div>

      {/* Price */}
      <p className="text-xl font-semibold text-[#97c93e]">{formatLKR(price)}</p>

      {/* Variant selector */}
      {variants.length > 1 && (
        <div className="space-y-2">
          <p className="text-sm font-medium uppercase tracking-wider text-[#94a3b8]">
            Select variant
          </p>
          <div className="flex flex-wrap gap-2">
            {variants.map((v) => (
              <button
                key={v.id}
                type="button"
                onClick={() => handleSelect(v)}
                className={`rounded-lg border px-3 py-1.5 text-sm transition-colors ${
                  selected?.id === v.id
                    ? 'border-[#97c93e] bg-[#97c93e] text-[#051610]'
                    : 'border-white/15 text-[#cbd5e1] hover:border-[#97c93e]/50 hover:text-white'
                }`}
              >
                {v.sku}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Stock status */}
      <p className={`text-sm ${inStock ? 'text-[#97c93e]' : 'text-red-400'}`}>
        {inStock
          ? `In stock (${formatQuantityWithUnit(
              selected?.stockQuantity ?? 0,
              selected?.unitShortLabel,
            )} available)`
          : 'Out of stock'}
      </p>

      {/* Concern chips */}
      <ProductConcerns concerns={product.healthConcerns} />

      {/* Description */}
      {product.description && (
        <div className="prose prose-sm max-w-none text-[#cbd5e1]">
          <p>{product.description}</p>
        </div>
      )}

      {/* Quantity + Add to cart */}
      {inStock && selected && (
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
          <QuantityStepper
            value={qty}
            min={allowDecimal ? 0.0001 : 1}
            max={selected.stockQuantity}
            onChange={setQty}
            allowDecimal={allowDecimal}
            unitShortLabel={selected.unitShortLabel}
            ariaLabel="Quantity"
          />
          <div className="sm:ml-2">
            <AddToCartButton
              tenantSlug={tenantSlug}
              variant={selected}
              product={{ id: product.id, name: product.name, mainImageUrl: product.mainImageUrl }}
              quantity={qty}
              size="lg"
            />
          </div>
        </div>
      )}

      {!inStock && (
        <AddToCartButton
          tenantSlug={tenantSlug}
          variant={selected}
          product={{ id: product.id, name: product.name, mainImageUrl: product.mainImageUrl }}
          size="lg"
        />
      )}

      {currentQtyInCart > 0 && (
        <p className="text-xs text-[#94a3b8]">
          {formatQuantityWithUnit(currentQtyInCart, selected?.unitShortLabel)} of this item{' '}
          {currentQtyInCart === 1 ? 'is' : 'are'} already in your cart.
        </p>
      )}

      {/* Trust highlights */}
      <ProductTrustBar tenantName={tenantName} items={trustItems} />
    </div>
  );
}
