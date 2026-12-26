import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useCartStore } from '@/stores/cartStore';
import type { CartItem } from '@/stores/cartStore';

const item = (variantId: string, overrides: Partial<CartItem> = {}): Omit<CartItem, 'discountPercent'> => ({
  variantId,
  productName: `Product ${variantId}`,
  variantDescription: 'Default',
  sku: variantId.toUpperCase(),
  unitPrice: 100,
  quantity: 1,
  stockQuantity: 10,
  ...overrides,
});

describe('cart item order', () => {
  beforeEach(() => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.resolve({ ok: true, json: async () => ({}) })),
    );
    useCartStore.setState({ items: [] });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    useCartStore.setState({ items: [] });
  });

  it('puts the most recently added product first', () => {
    useCartStore.getState().addItem(item('first'));
    useCartStore.getState().addItem(item('second'));

    expect(useCartStore.getState().items.map((line) => line.variantId)).toEqual([
      'second',
      'first',
    ]);
  });

  it('moves an existing product back to the top and increments its quantity', () => {
    useCartStore.getState().addItem(item('first'));
    useCartStore.getState().addItem(item('second'));
    useCartStore.getState().addItem(item('first'));

    const lines = useCartStore.getState().items;
    expect(lines.map((line) => line.variantId)).toEqual(['first', 'second']);
    expect(lines[0]?.quantity).toBe(2);
  });

  it('caps the quantity at the available stock (ARGUS #64)', () => {
    const result = useCartStore.getState().addItem(item('oil', { quantity: 7, stockQuantity: 5 }));

    expect(result).toEqual({ added: 5, limited: true });
    expect(useCartStore.getState().items[0]?.quantity).toBe(5);
  });

  it('adds only the remaining stock to an existing line', () => {
    useCartStore.getState().addItem(item('oil', { quantity: 3, stockQuantity: 5 }));
    const result = useCartStore.getState().addItem(item('oil', { quantity: 3, stockQuantity: 5 }));

    expect(result).toEqual({ added: 2, limited: true });
    expect(useCartStore.getState().items[0]?.quantity).toBe(5);
  });

  it('does not add an out-of-stock item', () => {
    const result = useCartStore.getState().addItem(item('sold-out', { stockQuantity: 0 }));

    expect(result).toEqual({ added: 0, limited: true });
    expect(useCartStore.getState().items).toHaveLength(0);
  });

  it('clamps a manual quantity update to the stock', () => {
    useCartStore.getState().addItem(item('oil', { stockQuantity: 4 }));
    useCartStore.getState().updateQuantity('oil', 99);

    expect(useCartStore.getState().items[0]?.quantity).toBe(4);
  });

  it('allows decimal kg quantities for decimal-capable units and caps at stock', () => {
    const result = useCartStore.getState().addItem(
      item('cream', {
        quantity: 2.5,
        stockQuantity: 20,
        unitShortLabel: 'kg',
        unitAllowDecimal: true,
      }),
    );

    expect(result).toEqual({ added: 2.5, limited: false });
    expect(useCartStore.getState().items[0]?.quantity).toBe(2.5);

    useCartStore.getState().updateQuantity('cream', 25);
    expect(useCartStore.getState().items[0]?.quantity).toBe(20);

    useCartStore.getState().updateQuantity('cream', 0.25);
    expect(useCartStore.getState().items[0]?.quantity).toBe(0.25);
  });

  it('keeps whole-number products integer-capped', () => {
    const result = useCartStore.getState().addItem(
      item('soap', { quantity: 2, stockQuantity: 5, unitAllowDecimal: false }),
    );
    expect(result.added).toBe(2);
    useCartStore.getState().updateQuantity('soap', 2.9);
    expect(useCartStore.getState().items[0]?.quantity).toBe(2);
  });
});
