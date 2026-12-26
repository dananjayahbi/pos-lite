"use client";

/**
 * Compact product card used in carousels (Best Selling / Latest Products)
 * and category grids.
 *
 * Structure:
 *   <article>
 *     <Link>          ← wraps image + title + price (navigates to product)
 *     <AddToCartButton/>  ← sibling, NOT inside the link
 *   </article>
 *
 * Why split the link and the button? Putting an interactive element
 * (`<button>`) inside an `<a>` is invalid HTML, and browsers disagree
 * about whether clicks should navigate. Siblinging them sidesteps the
 * whole mess — and the AddToCartButton handles its own `e.stopPropagation`
 * as a defensive fallback.
 */

import React from 'react';
import Link from 'next/link';
import type { PublicProduct, PublicProductVariant } from '@/types/website.types';
import { ROUTES } from '@/config/site';
import { formatLKR } from '@/lib/utils';
import { AddToCartButton } from './AddToCartButton';

interface ProductCardProps {
  product: PublicProduct;
  tenantSlug: string;
  /** Optional override for the displayed image URL. */
  imageOverride?: string;
  /** Optional override for the displayed price (in LKR). */
  priceOverride?: number;
  /** Resolved category name; hidden when the product has no category. */
  categoryName?: string | undefined;
}

function pickImage(p: PublicProduct): string | undefined {
  return p.mainImageUrl ?? p.variants?.[0]?.imageUrls?.[0] ?? p.primaryVariant?.imageUrls?.[0];
}

function pickVariant(p: PublicProduct): PublicProductVariant | undefined {
  return p.primaryVariant ?? p.variants?.[0];
}

function pickPrice(p: PublicProduct): number {
  return (
    p.variants?.[0]?.retailPrice ??
    p.primaryVariant?.retailPrice ??
    0
  );
}

export function ProductCard({
  product,
  tenantSlug,
  imageOverride,
  priceOverride,
  categoryName,
}: ProductCardProps) {
  const image = imageOverride ?? pickImage(product);
  const price = priceOverride ?? pickPrice(product);
  const variant = pickVariant(product);

  return (
    <article className="product-card group flex h-full flex-col rounded-xl border border-white/10 bg-[#082017] p-3">
      <Link
        href={ROUTES.product(tenantSlug, product.id)}
        className="flex flex-1 flex-col"
      >
        <div className="product-card-image aspect-square overflow-hidden rounded-lg bg-[#051610] ring-1 ring-white/5">
          {image ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={image}
              alt={product.name}
              className="primary object-contain"
              loading="lazy"
            />
          ) : (
            <div className="flex aspect-square items-center justify-center text-xs text-[#64748b]">
              Image unavailable
            </div>
          )}
        </div>
        <div className="p-3 text-center">
          <h4
            className="mb-1 line-clamp-3 min-h-[3.15rem] text-xs font-medium leading-snug text-white"
            style={{ fontFamily: 'var(--font-serif), serif' }}
          >
            {product.name}
          </h4>
          {product.categoryId && categoryName ? (
            <p className="mb-1 truncate text-[10px] font-semibold tracking-wide text-[#94a3b8] uppercase">
              {categoryName}
            </p>
          ) : null}
          <p className="text-[13px] font-semibold text-[#97c93e]">
            {formatLKR(price)}
            {variant?.unitShortLabel ? (
              <span className="ml-1 text-[10px] font-normal text-[#94a3b8]">
                / {variant.unitShortLabel}
              </span>
            ) : null}
          </p>
        </div>
      </Link>
      <div className="px-3 pb-3">
        <AddToCartButton
          tenantSlug={tenantSlug}
          variant={variant}
          product={{ id: product.id, name: product.name, mainImageUrl: product.mainImageUrl }}
          size="md"
          variantStyle="outline"
          className="w-full"
          hideIcon
        />
      </div>
    </article>
  );
}