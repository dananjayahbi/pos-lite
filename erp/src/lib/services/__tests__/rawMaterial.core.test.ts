import { describe, it, expect } from 'vitest';
import {
  applyQuantityDelta,
  DEFAULT_RAW_MATERIAL_UNITS,
  getRawMaterialCategoryLabel,
  getRawMaterialStockStatus,
  getUnitLabel,
  getUnitShortLabel,
  humanizeRawMaterialCategoryKey,
  isRawMaterialLowStock,
  matchesRawMaterialStockStatus,
  parseRawMaterialStockStatus,
  RAW_MATERIAL_CATEGORY_LABELS,
  RAW_MATERIAL_CATEGORIES,
  RAW_MATERIAL_STOCK_STATUSES,
  slugifyRawMaterialCategoryKey,
  UNIT_LABELS,
  UNITS,
} from '@/lib/services/rawMaterial.core';

describe('rawMaterial.core - categories & units', () => {
  it('exposes all three built-in raw material categories', () => {
    expect(RAW_MATERIAL_CATEGORIES).toEqual([
      'OILS_LIQUIDS',
      'POWDERS_HERBS',
      'CHEMICALS',
    ]);
  });

  it('exposes liters, kilograms, unit-count and packaging units', () => {
    expect(UNITS).toEqual(['LITERS', 'KILOGRAMS', 'UNITS', 'ROLL', 'BOX', 'METER']);
    expect(DEFAULT_RAW_MATERIAL_UNITS).toEqual([
      { key: 'LITERS', name: 'Liters', shortLabel: 'L', allowDecimal: true },
      { key: 'KILOGRAMS', name: 'Kilograms', shortLabel: 'kg', allowDecimal: true },
      { key: 'UNITS', name: 'Units', shortLabel: 'unit', allowDecimal: false },
      { key: 'ROLL', name: 'Roll', shortLabel: 'roll', allowDecimal: false },
      { key: 'BOX', name: 'Box', shortLabel: 'box', allowDecimal: false },
      { key: 'METER', name: 'Meter', shortLabel: 'm', allowDecimal: false },
    ]);
  });

  it('returns human-readable category labels', () => {
    expect(getRawMaterialCategoryLabel('OILS_LIQUIDS')).toBe('Oils & Liquids');
    expect(getRawMaterialCategoryLabel('POWDERS_HERBS')).toBe('Powders & Herbs');
    expect(getRawMaterialCategoryLabel('CHEMICALS')).toBe('Chemicals');
    expect(Object.keys(RAW_MATERIAL_CATEGORY_LABELS).length).toBe(3);
  });

  it('falls back to a humanized label for tenant-defined categories', () => {
    expect(getRawMaterialCategoryLabel('BOTTLES_CAPS')).toBe('Bottles Caps');
  });

  it('returns unit labels and short labels', () => {
    expect(getUnitLabel('LITERS')).toBe('Liters');
    expect(getUnitLabel('KILOGRAMS')).toBe('Kilograms');
    expect(getUnitLabel('UNITS')).toBe('Units');
    expect(getUnitShortLabel('LITERS')).toBe('L');
    expect(getUnitShortLabel('KILOGRAMS')).toBe('kg');
    expect(getUnitShortLabel('UNITS')).toBe('unit');
    expect(getUnitLabel('METER')).toBe('Meter');
    expect(getUnitShortLabel('METER')).toBe('m');
    expect(Object.keys(UNIT_LABELS).length).toBe(6);
  });

  it('falls back to a humanized label for tenant-defined unit keys', () => {
    expect(getUnitLabel('BOTTLES')).toBe('Bottles');
    expect(getUnitLabel('SACHETS_10G')).toBe('Sachets 10g');
    expect(getUnitShortLabel('BOTTLES')).toBe('BOTTLES');
  });
});

describe('rawMaterial.core - custom category keys', () => {
  it('slugs category names into stable uppercase keys', () => {
    expect(slugifyRawMaterialCategoryKey('Bottles & Caps')).toBe('BOTTLES_CAPS');
    expect(slugifyRawMaterialCategoryKey('  Labels  ')).toBe('LABELS');
    expect(slugifyRawMaterialCategoryKey('Boxes/Containers')).toBe('BOXES_CONTAINERS');
  });

  it('falls back to CATEGORY when a name has no alphanumerics', () => {
    expect(slugifyRawMaterialCategoryKey('***')).toBe('CATEGORY');
  });

  it('humanizes keys when no stored display name is available', () => {
    expect(humanizeRawMaterialCategoryKey('BOTTLES_CAPS')).toBe('Bottles Caps');
    expect(humanizeRawMaterialCategoryKey('OILS_LIQUIDS')).toBe('Oils Liquids');
  });
});

describe('rawMaterial.core - stock status', () => {
  it('classifies zero quantity as OUT', () => {
    expect(getRawMaterialStockStatus(0, 5)).toBe('OUT');
    expect(getRawMaterialStockStatus(-2, 5)).toBe('OUT');
  });

  it('classifies quantity at or below a positive threshold as LOW', () => {
    expect(getRawMaterialStockStatus(5, 5)).toBe('LOW');
    expect(getRawMaterialStockStatus(3, 10)).toBe('LOW');
  });

  it('classifies quantity above threshold as OK', () => {
    expect(getRawMaterialStockStatus(20, 5)).toBe('OK');
  });

  it('ignores a zero threshold when quantity is positive', () => {
    expect(getRawMaterialStockStatus(10, 0)).toBe('OK');
  });

  it('isLowStock returns true only when not OK', () => {
    expect(isRawMaterialLowStock(0, 5)).toBe(true);
    expect(isRawMaterialLowStock(5, 5)).toBe(true);
    expect(isRawMaterialLowStock(20, 5)).toBe(false);
  });
});

/**
 * ARGUS #242 — the list filter used to page first and filter in memory, so
 * `total` described the unfiltered set. Filter and badge now share this rule.
 */
describe('rawMaterial.core - stock-status filter rule', () => {
  it('selects OUT only for quantities at or below zero', () => {
    expect(matchesRawMaterialStockStatus(0, 5, 'OUT')).toBe(true);
    expect(matchesRawMaterialStockStatus(-2, 5, 'OUT')).toBe(true);
    expect(matchesRawMaterialStockStatus(1, 5, 'OUT')).toBe(false);
  });

  it('selects LOW only for positive quantities at or below a positive threshold', () => {
    expect(matchesRawMaterialStockStatus(5, 5, 'LOW')).toBe(true);
    expect(matchesRawMaterialStockStatus(3, 10, 'LOW')).toBe(true);
    expect(matchesRawMaterialStockStatus(0, 5, 'LOW')).toBe(false);
    expect(matchesRawMaterialStockStatus(20, 5, 'LOW')).toBe(false);
    // A zero threshold never makes a positive quantity low.
    expect(matchesRawMaterialStockStatus(10, 0, 'LOW')).toBe(false);
  });

  it('selects OK above the threshold', () => {
    expect(matchesRawMaterialStockStatus(20, 5, 'OK')).toBe(true);
    expect(matchesRawMaterialStockStatus(10, 0, 'OK')).toBe(true);
    expect(matchesRawMaterialStockStatus(3, 10, 'OK')).toBe(false);
  });

  it('matches exactly one status per quantity', () => {
    for (const quantity of [0, 3, 50]) {
      const matched = RAW_MATERIAL_STOCK_STATUSES.filter((status) =>
        matchesRawMaterialStockStatus(quantity, 5, status),
      );
      expect(matched).toHaveLength(1);
    }
  });
});

describe('rawMaterial.core - stock-status param mapping', () => {
  it('accepts the three filter values', () => {
    expect(parseRawMaterialStockStatus('OK')).toBe('OK');
    expect(parseRawMaterialStockStatus('LOW')).toBe('LOW');
    expect(parseRawMaterialStockStatus('OUT')).toBe('OUT');
  });

  it('ignores unknown, lowercase and missing values', () => {
    expect(parseRawMaterialStockStatus('low')).toBeUndefined();
    expect(parseRawMaterialStockStatus('')).toBeUndefined();
    expect(parseRawMaterialStockStatus(null)).toBeUndefined();
    expect(parseRawMaterialStockStatus(undefined)).toBeUndefined();
  });
});

describe('rawMaterial.core - quantity arithmetic', () => {
  it('adds a positive delta', () => {
    expect(applyQuantityDelta(10, 5)).toBe(15);
  });

  it('subtracts a delta that stays non-negative', () => {
    expect(applyQuantityDelta(10, -4)).toBe(6);
  });

  it('rejects a delta that would drop below zero', () => {
    expect(() => applyQuantityDelta(3, -5)).toThrow('Insufficient stock');
  });

  it('allows a delta that lands exactly at zero', () => {
    expect(applyQuantityDelta(3, -3)).toBe(0);
  });
});
