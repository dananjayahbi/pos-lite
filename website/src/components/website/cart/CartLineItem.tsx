"use client";

/**
 * A single line in the cart drawer / cart page.
 *
 *   ┌──────────────────────────────────────────────────────────────┐
 *   │ [thumb]  Product name                  Rs. 1,200            │
 *   │          SKU                            [−] 2 [+]  [remove] │
 *   └──────────────────────────────────────────────────────────────┘
 */

import React from 'react';
import Link from 'next/link';
import { Trash2 } from 'lucide-react';
import { ROUTES } from '@/config/site';
import { formatLKR } from '@/lib/utils';
import { useCartStore } from '@/stores/cartStore';
import { QuantityStepper } from './QuantityStepper';

interface CartLineItemProps {
  tenantSlug: string;
  variantId: string;
  productName: string;
  variantSku: string;
  image: string;
  price: number;
  quantity: number;
  maxStock: number;
  unitShortLabel?: string | undefined;
  unitAllowDecimal?: boolean | undefined;
  /** Called when the user clicks the product link so the drawer can close. */
  onNavigate?: () => void;
}

export function CartLineItem({
  tenantSlug,
  variantId,
  productId,
  productName,
  variantSku,
  image,
  price,
  quantity,
  maxStock,
  unitShortLabel,
  unitAllowDecimal = false,
  onNavigate,
}: CartLineItemProps & { productId: string }) {
  const setQuantity = useCartStore((s) => s.setQuantity);
  const removeItem = useCartStore((s) => s.removeItem);

  const lineTotal = price * quantity;

  return (
    <div className="flex gap-3 rounded-[20px] border border-white/10 bg-[#051610]/70 p-3">
      {/* Thumbnail */}
      <Link
        href={ROUTES.product(tenantSlug, productId)}
        {...(onNavigate ? { onClick: onNavigate } : {})}
        className="relative h-20 w-20 flex-shrink-0 overflow-hidden rounded-xl bg-[#082017]"
      >
        {image ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={image}
            alt={productName}
            className="h-full w-full object-cover"
          />
        ) : (
          <div className="flex h-full w-full items-center justify-center text-[10px] text-[#64748b]">
            No image
          </div>
        )}
      </Link>

      {/* Body */}
      <div className="flex flex-1 flex-col gap-1">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <Link
              href={ROUTES.product(tenantSlug, productId)}
              {...(onNavigate ? { onClick: onNavigate } : {})}
              className="line-clamp-2 text-sm font-medium text-white hover:underline"
            >
              {productName}
            </Link>
            <p className="text-xs text-[#94a3b8]">SKU: {variantSku}</p>
          </div>
          <button
            type="button"
            onClick={() => removeItem(tenantSlug, variantId)}
            aria-label={`Remove ${productName} from cart`}
            className="rounded p-1 text-[#64748b] transition-colors hover:bg-white/10 hover:text-red-400"
          >
            <Trash2 size={14} />
          </button>
        </div>

        <div className="mt-auto flex items-center justify-between gap-2">
          <QuantityStepper
            value={quantity}
            min={unitAllowDecimal ? 0.0001 : 1}
            max={maxStock}
            size="sm"
            allowDecimal={unitAllowDecimal}
            unitShortLabel={unitShortLabel}
            onChange={(q) => setQuantity(tenantSlug, variantId, q)}
          />
          <p className="text-sm font-semibold tabular-nums text-white">{formatLKR(lineTotal)}</p>
        </div>
      </div>
    </div>
  );
}