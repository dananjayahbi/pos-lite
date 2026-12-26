'use client';

/**
 * Reference-styled shop product card (matches `shop.html` `.shop-card`).
 *
 * Structure mirrors the existing ProductCard contract — an `<article>` whose
 * inner `<Link>` wraps image + title + price so navigation still works, with a
 * sibling AddToCartButton (never nested inside the anchor).
 *
 * We reuse the reference `shop-card-*` CSS classes defined in globals.css so
 * the grid, hover lift and green glow match the reference shop.html exactly.
 */

import React from 'react';
import Link from 'next/link';
import type { PublicProduct, PublicProductVariant } from '@/types/website.types';
import { ROUTES } from '@/config/site';
import { formatLKR } from '@/lib/utils';
import { AddToCartButton } from '@/components/website/cart/AddToCartButton';

interface ShopProductCardProps {
  product: PublicProduct;
  tenantSlug: string;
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
  return p.variants?.[0]?.retailPrice ?? p.primaryVariant?.retailPrice ?? 0;
}

export function ShopProductCard({ product, tenantSlug, categoryName }: ShopProductCardProps) {
  const image = pickImage(product);
  const price = pickPrice(product);
  const variant = pickVariant(product);

  return (
    <article className="shop-card group">
      <Link href={ROUTES.product(tenantSlug, product.id)} className="flex flex-1 flex-col">
        <div className="shop-card-img-wrap">
          {image ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={image}
              alt={product.name}
              className="shop-card-img"
              loading="lazy"
            />
          ) : (
            <div className="flex aspect-square items-center justify-center text-xs text-[#64748b]">
              Image unavailable
            </div>
          )}
        </div>
        <div className="shop-card-body">
          <h4 className="shop-card-title">{product.name}</h4>
          {product.categoryId && categoryName ? (
            <p className="shop-card-category">{categoryName}</p>
          ) : null}
          <p className="shop-card-price">
            {formatLKR(price)}
            {variant?.unitShortLabel ? (
              <span className="ml-1 text-[10px] font-normal text-[#94a3b8]">
                / {variant.unitShortLabel}
              </span>
            ) : null}
          </p>
        </div>
      </Link>

      {/* Collapsed slot for the hover-revealed CTA. The inner wrapper is what
          actually collapses to 0 height — animating `grid-template-rows` on a
          wrapper whose only child is the button leaves the button's own height
          as the row size, so the slot never collapses and leaves a dead band
          under the price. */}
      <div className="shop-card-cta-slot">
        <div className="shop-card-cta-inner">
          <AddToCartButton
            tenantSlug={tenantSlug}
            variant={variant}
            product={{ id: product.id, name: product.name, mainImageUrl: product.mainImageUrl }}
            size="md"
            variantStyle="outline"
            className="shop-card-cta"
            hideIcon
          />
        </div>
      </div>
    </article>
  );
}
