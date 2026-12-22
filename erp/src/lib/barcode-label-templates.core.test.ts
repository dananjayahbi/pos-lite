import { describe, expect, it } from 'vitest';

import {
  BARCODE_LABEL_CUSTOM_ID,
  BARCODE_LABEL_FIELD_LABELS,
  BARCODE_LABEL_TEMPLATES,
  barcodeLabelFields,
  barcodeLabelHasField,
  barcodeLabelPaddingMm,
  barcodeLabelSize,
  barcodeLabelTemplateSummary,
  createCustomBarcodeLabelTemplate,
  getBarcodeLabelTemplate,
  resolveBarcodeLabelTemplate,
  thermalBarcodePrintStyles,
  validateBarcodeCustomSize,
} from '@/lib/barcode-label-templates.core';
import { BARCODE_LABELS_PER_SHEET } from '@/lib/barcode-sheet.core';

/**
 * ARGUS #157: the Barcode Printing page and the inventory Print Labels dialog
 * used to describe different, undocumented label formats. Both now read these
 * shared definitions, so a template always has one size and field set.
 */
describe('barcode label templates', () => {
  it('defines the A4 sheet plus common thermal roll sizes', () => {
    expect(BARCODE_LABEL_TEMPLATES.map((template) => template.id)).toEqual([
      'a4-24up',
      'thermal-4x6',
      'thermal-5x3',
      'thermal-5x25',
      'thermal-4x3',
      'thermal-6x4',
    ]);
  });

  it('keeps the A4 template on the shared 24-up sheet grid', () => {
    const a4 = getBarcodeLabelTemplate('a4-24up');

    expect(a4.continuousRoll).toBe(false);
    expect(a4.columns).toBe(3);
    expect(a4.rows).toBe(8);
    expect(a4.labelsPerPage).toBe(24);
    expect(a4.labelsPerPage).toBe(BARCODE_LABELS_PER_SHEET);
    expect(a4.sheet).toEqual({ widthMm: 210, heightMm: 297, marginMm: 5 });
    expect(barcodeLabelSize(a4)).toBe('63.5 x 33.9 mm');
  });

  it('defines the thermal roll as one 40 x 60 mm label per feed', () => {
    const thermal = getBarcodeLabelTemplate('thermal-4x6');

    expect(thermal.continuousRoll).toBe(true);
    expect(thermal.labelsPerPage).toBeNull();
    expect(thermal.sheet).toBeNull();
    expect(barcodeLabelSize(thermal)).toBe('40 x 60 mm');
    expect(thermal.density).toBe('full');
  });

  it.each([
    ['thermal-5x3', 50, 30, 'compact'],
    ['thermal-5x25', 50, 25, 'compact'],
    ['thermal-4x3', 40, 30, 'compact'],
    ['thermal-6x4', 60, 40, 'full'],
  ] as const)('defines %s as a continuous thermal roll', (id, widthMm, heightMm, density) => {
    const template = getBarcodeLabelTemplate(id);
    expect(template.continuousRoll).toBe(true);
    expect(template.widthMm).toBe(widthMm);
    expect(template.heightMm).toBe(heightMm);
    expect(template.density).toBe(density);
    expect(template.columns).toBe(1);
    expect(template.rows).toBe(1);
  });

  it('documents the field set per template', () => {
    const a4 = getBarcodeLabelTemplate('a4-24up');
    const thermal = getBarcodeLabelTemplate('thermal-4x6');
    const tiny = getBarcodeLabelTemplate('thermal-5x25');

    // The compact A4 label has no room for the brand.
    expect(barcodeLabelHasField(a4, 'brand')).toBe(false);
    expect(barcodeLabelHasField(a4, 'productName')).toBe(true);
    expect(barcodeLabelHasField(a4, 'barcode')).toBe(true);
    expect(barcodeLabelHasField(a4, 'price')).toBe(true);

    expect(barcodeLabelHasField(thermal, 'brand')).toBe(true);
    expect(barcodeLabelFields(thermal)).not.toContain('Low-stock dot');
    expect(barcodeLabelFields(thermal)).toContain('Brand');

    // Tiny 50 x 25 mm stickers keep the essential product/barcode/price fields only.
    expect(barcodeLabelHasField(tiny, 'sku')).toBe(false);
    expect(barcodeLabelHasField(tiny, 'brand')).toBe(false);
    expect(barcodeLabelHasField(tiny, 'barcode')).toBe(true);
    expect(barcodeLabelHasField(tiny, 'price')).toBe(true);
    expect(barcodeLabelPaddingMm(thermal)).toBeGreaterThan(barcodeLabelPaddingMm(tiny));
  });

  it('summarises size, layout and fields in one line', () => {
    expect(barcodeLabelTemplateSummary(getBarcodeLabelTemplate('a4-24up'))).toContain(
      '24 labels per A4 sheet (3 x 8)',
    );
    expect(barcodeLabelTemplateSummary(getBarcodeLabelTemplate('thermal-4x6'))).toContain(
      'continuous roll, one label per feed',
    );
  });

  it('builds a custom thermal label and adapts fields to its size', () => {
    const compact = createCustomBarcodeLabelTemplate(50, 25);
    expect(compact.id).toBe(BARCODE_LABEL_CUSTOM_ID);
    expect(compact.continuousRoll).toBe(true);
    expect(compact.widthMm).toBe(50);
    expect(compact.heightMm).toBe(25);
    expect(compact.density).toBe('compact');
    expect(compact.fields).not.toContain('brand');

    const full = createCustomBarcodeLabelTemplate(50, 40);
    expect(full.density).toBe('full');
    expect(full.fields).toContain('brand');
    expect((full.fields as readonly string[]).includes('lowStockDot')).toBe(false);

    expect(resolveBarcodeLabelTemplate(BARCODE_LABEL_CUSTOM_ID, { widthMm: 50, heightMm: 30 })).toMatchObject({
      id: BARCODE_LABEL_CUSTOM_ID,
      widthMm: 50,
      heightMm: 30,
    });
    expect(resolveBarcodeLabelTemplate('thermal-4x6')).toBe(
      getBarcodeLabelTemplate('thermal-4x6'),
    );
  });

  it('validates custom width and height ranges', () => {
    expect(validateBarcodeCustomSize(50, 30)).toBeNull();
    expect(validateBarcodeCustomSize(10, 30)).toContain('Width must be between');
    expect(validateBarcodeCustomSize(50, 500)).toContain('Height must be between');
    expect(validateBarcodeCustomSize(Number.NaN, 30)).toContain('Enter a width');
  });

  it('locks thermal print CSS to the sticker size with zero margins and no overflow', () => {
    const css = thermalBarcodePrintStyles(getBarcodeLabelTemplate('thermal-4x6'), 'print-root');
    expect(css).toContain('@page { size: 40mm 60mm; margin: 0; }');
    expect(css).toContain('html, body { margin: 0 !important; padding: 0 !important;');
    expect(css).toContain('.print-root');
    expect(css).toContain('width: 40mm !important;');
    expect(css).toContain('height: 60mm !important;');
    expect(css).toContain('overflow: hidden !important;');
    expect(css).toContain('break-after: page;');

    const smallCss = thermalBarcodePrintStyles(
      createCustomBarcodeLabelTemplate(50, 25),
      'print-root',
    );
    expect(smallCss).toContain('@page { size: 50mm 25mm; margin: 0; }');
  });

  it('has no low-stock dot field on barcode labels', () => {
    expect('lowStockDot' in BARCODE_LABEL_FIELD_LABELS).toBe(false);
    for (const template of BARCODE_LABEL_TEMPLATES) {
      expect((template.fields as readonly string[]).includes('lowStockDot')).toBe(false);
    }
  });

  it('has a label for every declared field and rejects unknown templates', () => {
    for (const template of BARCODE_LABEL_TEMPLATES) {
      for (const field of template.fields) {
        expect(BARCODE_LABEL_FIELD_LABELS[field]).toBeTruthy();
      }
    }

    expect(() =>
      getBarcodeLabelTemplate('unknown' as 'a4-24up'),
    ).toThrow('Unknown barcode label template');
  });
});
