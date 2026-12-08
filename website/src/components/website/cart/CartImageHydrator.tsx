"use client";

/**
 * Repairs cart thumbnails for lines that were persisted before the store knew
 * about the product-level `mainImageUrl`.
 *
 * Variants almost always come back from the public API with an empty
 * `imageUrls` array — the uploaded image lives on the product. New cart lines
 * therefore snapshot `mainImageUrl`, but an existing `localStorage` cart keeps
 * its empty string. This component looks those products up once and patches
 * the store, so the drawer, cart page and checkout all show the image without
 * asking the customer to re-add the item.
 *
 * Renders nothing; mount it once where the cart is mounted (`CartDrawerHost`).
 */

import { useEffect, useRef } from 'react';
import { SITE } from '@/config/site';
import { buildApiUrl } from '@/lib/utils';
import { useCartStore } from '@/stores/cartStore';

interface CartImageHydratorProps {
  tenantSlug: string;
}

interface PublicProductImageResponse {
  product?: {
    mainImageUrl?: string | null;
    variants?: { id: string; imageUrls?: string[] }[];
  } | null;
}

const EMPTY_LINES: ReadonlyArray<never> = Object.freeze([]) as ReadonlyArray<never>;

export function CartImageHydrator({ tenantSlug }: CartImageHydratorProps) {
  const lines = useCartStore((s) => s.carts[tenantSlug]?.lines ?? EMPTY_LINES);
  const patchImages = useCartStore((s) => s.patchImages);

  // Products we already looked up. Prevents a failed request from being
  // retried on every store update (and stops the effect looping after patch).
  const attempted = useRef(new Set<string>());

  useEffect(() => {
    const missing = lines.filter((l) => !l.image && !attempted.current.has(l.productId));
    if (missing.length === 0) return;

    const productIds = [...new Set(missing.map((l) => l.productId))];
    for (const productId of productIds) attempted.current.add(productId);

    let cancelled = false;

    void (async () => {
      const imagesByProduct = new Map<string, string>();

      await Promise.all(
        productIds.map(async (productId) => {
          const url = buildApiUrl(
            SITE.apiBaseUrl,
            `/api/public/site/${encodeURIComponent(tenantSlug)}/products/${encodeURIComponent(productId)}`,
          );
          if (!url) return;

          try {
            const response = await fetch(url, { headers: { Accept: 'application/json' } });
            if (!response.ok) return;
            const body = (await response.json()) as PublicProductImageResponse;
            const product = body?.product;
            if (!product) return;

            const image =
              product.mainImageUrl ??
              product.variants?.find((v) => (v.imageUrls?.length ?? 0) > 0)?.imageUrls?.[0];
            if (image) imagesByProduct.set(productId, image);
          } catch {
            // Network hiccup — keep the placeholder; a reload can retry.
          }
        }),
      );

      if (cancelled || imagesByProduct.size === 0) return;

      const patches: Record<string, string> = {};
      for (const line of lines) {
        const image = imagesByProduct.get(line.productId);
        if (!line.image && image) patches[line.variantId] = image;
      }
      if (Object.keys(patches).length > 0) patchImages(tenantSlug, patches);
    })();

    return () => {
      cancelled = true;
    };
  }, [lines, tenantSlug, patchImages]);

  return null;
}
