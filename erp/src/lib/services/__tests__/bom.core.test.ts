import { describe, it, expect } from 'vitest';
import {
  bomCreateDecision,
  bomUpdateChangesRecipe,
  bomVariantIneligibilityReason,
  buildProductionBatchNumber,
  canModifyBom,
  computeConsumptionPlan,
  computeIngredientRequirement,
  findDuplicateRawMaterialIds,
  getInsufficientIngredients,
  hasInsufficientIngredients,
  isSourceEligibleForProduction,
  isVariantEligibleForBom,
  toBomIngredient,
  type BomIngredient,
} from '@/lib/services/bom.core';
import { Prisma } from '@/generated/prisma/client';

describe('bom.core - buildProductionBatchNumber', () => {
  it('builds a deterministic MFG batch number from the production-log id', () => {
    expect(buildProductionBatchNumber('cmabc123xyz789', new Date('2026-11-01T12:00:00Z'))).toBe(
      'MFG-20261101-23XYZ789',
    );
  });

  it('strips non-alphanumerics and uppercases the suffix', () => {
    expect(buildProductionBatchNumber('ab-cd_ef', new Date('2026-01-02T00:00:00Z'))).toBe(
      'MFG-20260102-ABCDEF',
    );
  });

  it('falls back to BATCH when the id has no usable characters', () => {
    expect(buildProductionBatchNumber('---', new Date('2026-01-02T00:00:00Z'))).toBe(
      'MFG-20260102-BATCH',
    );
  });
});

describe('bom.core - computeIngredientRequirement', () => {
  it('multiplies quantity per unit by units produced', () => {
    expect(computeIngredientRequirement(0.5, 10)).toBe(5);
    expect(computeIngredientRequirement(2, 3)).toBe(6);
  });

  it('throws on zero/negative/non-finite units', () => {
    expect(() => computeIngredientRequirement(1, 0)).toThrow();
    expect(() => computeIngredientRequirement(1, -2)).toThrow();
    expect(() => computeIngredientRequirement(1, Number.NaN)).toThrow();
  });

  it('supports decimal produced quantities for kg/L finished goods', () => {
    expect(computeIngredientRequirement(0.5, 1.5)).toBe(0.75);
    expect(computeIngredientRequirement(0.1, 2.5)).toBe(0.25);
  });

  it('throws on negative quantity per unit', () => {
    expect(() => computeIngredientRequirement(-1, 5)).toThrow();
  });
});

describe('bom.core - computeConsumptionPlan', () => {
  const ingredients: BomIngredient[] = [
    {
      rawMaterialId: 'a',
      rawMaterialName: 'Oil',
      unit: 'LITERS',
      quantityPerUnit: 0.5,
      available: 3,
    },
    {
      rawMaterialId: 'b',
      rawMaterialName: 'Herb',
      unit: 'KILOGRAMS',
      quantityPerUnit: 1,
      available: 2,
    },
  ];

  it('marks lines insufficient when required exceeds available', () => {
    const plan = computeConsumptionPlan(ingredients, 3);
    expect(plan).toHaveLength(2);
    expect(plan[0]).toMatchObject({ required: 1.5, available: 3, insufficient: false });
    expect(plan[1]).toMatchObject({ required: 3, available: 2, insufficient: true });
  });

  it('flags the whole plan as insufficient when any line is short', () => {
    const plan = computeConsumptionPlan(ingredients, 3);
    expect(hasInsufficientIngredients(plan)).toBe(true);
  });

  it('reports a sufficient plan when available stock covers the run', () => {
    const plan = computeConsumptionPlan(ingredients, 1);
    expect(hasInsufficientIngredients(plan)).toBe(false);
    expect(getInsufficientIngredients(plan)).toEqual([]);
  });

  it('sorts insufficient lines by largest shortfall first', () => {
    const big: BomIngredient = {
      rawMaterialId: 'c',
      rawMaterialName: 'Chemical',
      unit: 'KILOGRAMS',
      quantityPerUnit: 5,
      available: 1,
    };
    const plan = computeConsumptionPlan([...ingredients, big], 3);
    const short = getInsufficientIngredients(plan);
    expect(short.map((s) => s.rawMaterialId)).toEqual(['c', 'b']);
  });
});

describe('bom.core - toBomIngredient', () => {
  it('converts Prisma decimal fields to numbers', () => {
    const ingredient = toBomIngredient({
      id: 'i1',
      rawMaterialId: 'rm1',
      quantityPerUnit: new Prisma.Decimal('1.25'),
      rawMaterial: {
        id: 'rm1',
        name: 'Coconut oil',
        unit: 'LITERS',
        quantity: new Prisma.Decimal('4.5'),
      },
    });
    expect(ingredient).toMatchObject({
      rawMaterialId: 'rm1',
      rawMaterialName: 'Coconut oil',
      unit: 'LITERS',
      quantityPerUnit: 1.25,
      available: 4.5,
    });
  });

  it('falls back to safe defaults when raw material is missing', () => {
    const ingredient = toBomIngredient({
      id: 'i2',
      rawMaterialId: 'rmX',
      quantityPerUnit: new Prisma.Decimal('2'),
      rawMaterial: null,
    });
    expect(ingredient).toMatchObject({
      rawMaterialName: 'Unknown material',
      unit: 'KILOGRAMS',
      available: 0,
      quantityPerUnit: 2,
    });
  });
});

describe('bom.core - isSourceEligibleForProduction', () => {
  it('returns true for manufactured goods', () => {
    expect(isSourceEligibleForProduction('MANUFACTURED')).toBe(true);
  });

  it('returns false for traded goods', () => {
    expect(isSourceEligibleForProduction('TRADED')).toBe(false);
  });
});

describe('bom.core - isVariantEligibleForBom', () => {
  it('accepts a manufactured variant with no BOM', () => {
    expect(
      isVariantEligibleForBom({ productSource: 'MANUFACTURED', hasExistingBom: false }),
    ).toBe(true);
    expect(
      bomVariantIneligibilityReason({
        productSource: 'MANUFACTURED',
        hasExistingBom: false,
      }),
    ).toBeNull();
  });

  it('rejects traded goods', () => {
    expect(
      isVariantEligibleForBom({ productSource: 'TRADED', hasExistingBom: false }),
    ).toBe(false);
    expect(
      bomVariantIneligibilityReason({ productSource: 'TRADED', hasExistingBom: false }),
    ).toBe('NOT_MANUFACTURED');
  });

  it('rejects a variant that already owns a BOM', () => {
    expect(
      isVariantEligibleForBom({ productSource: 'MANUFACTURED', hasExistingBom: true }),
    ).toBe(false);
    expect(
      bomVariantIneligibilityReason({
        productSource: 'MANUFACTURED',
        hasExistingBom: true,
      }),
    ).toBe('BOM_EXISTS');
  });

  it('reports the source reason before the existing-BOM reason', () => {
    expect(
      bomVariantIneligibilityReason({ productSource: 'TRADED', hasExistingBom: true }),
    ).toBe('NOT_MANUFACTURED');
  });
});

describe('bom.core - canModifyBom', () => {
  it('allows edits while no production run references the recipe', () => {
    expect(canModifyBom(0)).toBe(true);
  });

  it('locks the recipe from the first recorded production run', () => {
    expect(canModifyBom(1)).toBe(false);
    expect(canModifyBom(4)).toBe(false);
    expect(canModifyBom(1000)).toBe(false);
  });

  it('fails closed when the count is not a finite number', () => {
    expect(canModifyBom(Number.NaN)).toBe(false);
    expect(canModifyBom(Number.POSITIVE_INFINITY)).toBe(false);
  });
});

describe('bom.core - findDuplicateRawMaterialIds', () => {
  it('returns nothing when every material is used once', () => {
    expect(findDuplicateRawMaterialIds([])).toEqual([]);
    expect(
      findDuplicateRawMaterialIds([{ rawMaterialId: 'a' }, { rawMaterialId: 'b' }]),
    ).toEqual([]);
  });

  it('reports a repeated material once', () => {
    expect(
      findDuplicateRawMaterialIds([
        { rawMaterialId: 'a' },
        { rawMaterialId: 'a' },
        { rawMaterialId: 'a' },
        { rawMaterialId: 'b' },
      ]),
    ).toEqual(['a']);
  });

  it('reports each duplicated material in first-duplicate order', () => {
    expect(
      findDuplicateRawMaterialIds([
        { rawMaterialId: 'a' },
        { rawMaterialId: 'b' },
        { rawMaterialId: 'b' },
        { rawMaterialId: 'a' },
      ]),
    ).toEqual(['b', 'a']);
  });

  it('ignores empty placeholder rows', () => {
    expect(
      findDuplicateRawMaterialIds([
        { rawMaterialId: '' },
        { rawMaterialId: '' },
        { rawMaterialId: 'a' },
      ]),
    ).toEqual([]);
  });
});

describe('bomCreateDecision', () => {
  it('creates when no row exists', () => {
    expect(bomCreateDecision(null)).toBe('create');
    expect(bomCreateDecision(undefined)).toBe('create');
  });

  it('conflicts with a live BOM', () => {
    expect(bomCreateDecision({ deletedAt: null })).toBe('exists');
  });

  it('revives a soft-deleted BOM instead of blocking the variant forever', () => {
    expect(bomCreateDecision({ deletedAt: new Date() })).toBe('revive');
  });
});

describe('bomUpdateChangesRecipe (ARGUS #251)', () => {
  it('treats an isActive-only update as lifecycle, not a recipe edit', () => {
    expect(bomUpdateChangesRecipe({})).toBe(false);
    expect(bomUpdateChangesRecipe({ name: 'x' })).toBe(true);
    expect(bomUpdateChangesRecipe({ notes: 'x' })).toBe(true);
    expect(bomUpdateChangesRecipe({ ingredients: [] })).toBe(true);
  });
});
