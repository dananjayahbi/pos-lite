import { beforeEach, describe, expect, it } from 'vitest';

import { useCartStore } from '@/stores/cartStore';
import type { PublicProductVariant } from '@/types/website.types';

const TENANT = 'dilani';

function variant(overrides: Partial<PublicProductVariant> = {}): PublicProductVariant {
  return {
    id: 'v1',
    sku: 'SKU-1',
    form: 'OIL',
    retailPrice: 100,
    imageUrls: [],
    stockQuantity: 5,
    productId: 'p1',
    ...overrides,
  };
}

function add(overrides: Partial<PublicProductVariant> = {}, mainImageUrl?: string) {
  useCartStore.getState().addItem(TENANT, variant(overrides), {
    id: overrides.productId ?? 'p1',
    name: 'Mahanyarayan Oil',
    mainImageUrl,
  });
}

function lines() {
  return useCartStore.getState().carts[TENANT]?.lines ?? [];
}

beforeEach(() => {
  useCartStore.setState({ carts: {}, drawerTenant: null });
});

describe('cart line image snapshot', () => {
  it('falls back to the product main image when the variant has none', () => {
    add({}, 'https://cdn.example.com/mahanarayan.jpg');
    expect(lines()[0]?.image).toBe('https://cdn.example.com/mahanarayan.jpg');
  });

  it('prefers a variant image over the product main image', () => {
    add({ imageUrls: ['https://cdn.example.com/variant.jpg'] }, 'https://cdn.example.com/main.jpg');
    expect(lines()[0]?.image).toBe('https://cdn.example.com/variant.jpg');
  });

  it('keeps the image empty when neither source exists', () => {
    add();
    expect(lines()[0]?.image).toBe('');
  });

  it('refreshes a stale line snapshot when the same variant is added again', () => {
    add();
    expect(lines()[0]?.image).toBe('');

    add({}, 'https://cdn.example.com/mahanarayan.jpg');

    expect(lines()).toHaveLength(1);
    expect(lines()[0]?.image).toBe('https://cdn.example.com/mahanarayan.jpg');
  });
});

describe('patchImages', () => {
  it('fills missing images without touching lines that already have one', () => {
    add();
    add({ id: 'v2', sku: 'SKU-2' });

    useCartStore.getState().patchImages(TENANT, {
      v1: 'https://cdn.example.com/v1.jpg',
      v2: 'https://cdn.example.com/v2.jpg',
    });

    expect(lines().map((l) => l.image)).toEqual([
      'https://cdn.example.com/v1.jpg',
      'https://cdn.example.com/v2.jpg',
    ]);

    // A second pass must not overwrite the now-present image.
    useCartStore.getState().patchImages(TENANT, { v1: 'https://cdn.example.com/other.jpg' });
    expect(lines()[0]?.image).toBe('https://cdn.example.com/v1.jpg');
  });
});
