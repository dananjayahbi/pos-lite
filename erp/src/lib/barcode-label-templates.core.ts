/**
 * The single source of truth for barcode label templates (ARGUS #157).
 *
 * The sidebar Barcode Printing page and the inventory "Print Labels" dialog
 * used to be two undocumented, drifting formats: A4 24-up carried no brand and
 * no low-stock dot, while thermal 4 x 6 cm carried both. Both surfaces now read
 * the same template definitions, offer the same templates, and render the same
 * field set per template. Adding a field or changing a dimension here changes
 * every label at once.
 */

export type BarcodeLabelTemplateId =
  | 'a4-24up'
  | 'thermal-4x6'
  | 'thermal-5x3'
  | 'thermal-5x25'
  | 'thermal-4x3'
  | 'thermal-6x4';

export const BARCODE_LABEL_CUSTOM_ID = 'thermal-custom';

export type BarcodeLabelSelectionId =
  | BarcodeLabelTemplateId
  | typeof BARCODE_LABEL_CUSTOM_ID;

export type BarcodeLabelField =
  | 'brand'
  | 'productName'
  | 'variant'
  | 'sku'
  | 'barcode'
  | 'price';

/** `sheet` is used by the A4 grid renderer; thermal labels are full/compact. */
export type BarcodeLabelDensity = 'sheet' | 'full' | 'compact';

export interface BarcodeLabelTemplate {
  id: BarcodeLabelSelectionId;
  /** Operator-facing name shown in the template switch. */
  name: string;
  /** One-line explanation of size, layout and field set. */
  description: string;
  widthMm: number;
  heightMm: number;
  columns: number;
  rows: number;
  /**
   * Labels on one printed page, or `null` for a continuous thermal roll where
   * the printer feeds one label per page.
   */
  labelsPerPage: number | null;
  continuousRoll: boolean;
  /** A4 sheet geometry; `null` for a roll. */
  sheet: { widthMm: number; heightMm: number; marginMm: number } | null;
  density: BarcodeLabelDensity;
  fields: readonly BarcodeLabelField[];
}

export const BARCODE_LABEL_CUSTOM_LIMITS = {
  minWidthMm: 25,
  maxWidthMm: 120,
  minHeightMm: 20,
  maxHeightMm: 160,
} as const;

export const BARCODE_LABEL_FIELD_LABELS: Record<BarcodeLabelField, string> = {
  brand: 'Brand',
  productName: 'Product name',
  variant: 'Form / pack',
  sku: 'SKU',
  barcode: 'Barcode',
  price: 'Price',
};

const FULL_THERMAL_FIELDS: readonly BarcodeLabelField[] = [
  'brand',
  'productName',
  'variant',
  'sku',
  'barcode',
  'price',
];

const COMPACT_THERMAL_FIELDS: readonly BarcodeLabelField[] = [
  'productName',
  'sku',
  'barcode',
  'price',
];

const TINY_THERMAL_FIELDS: readonly BarcodeLabelField[] = [
  'productName',
  'barcode',
  'price',
];

export const BARCODE_LABEL_TEMPLATES: readonly BarcodeLabelTemplate[] = [
  {
    id: 'a4-24up',
    name: 'A4 24-up',
    description:
      '24 labels on one A4 sheet (3 columns x 8 rows), 63.5 x 33.9 mm each: product name, form/pack, barcode, SKU and price.',
    widthMm: 63.5,
    heightMm: 33.9,
    columns: 3,
    rows: 8,
    labelsPerPage: 24,
    continuousRoll: false,
    sheet: { widthMm: 210, heightMm: 297, marginMm: 5 },
    density: 'sheet',
    fields: ['productName', 'variant', 'barcode', 'sku', 'price'],
  },
  {
    id: 'thermal-4x6',
    name: 'Thermal 40 x 60 mm',
    description:
      'One 40 x 60 mm label per feed on a continuous thermal roll: brand, product name, form/pack, SKU, barcode and price.',
    widthMm: 40,
    heightMm: 60,
    columns: 1,
    rows: 1,
    labelsPerPage: null,
    continuousRoll: true,
    sheet: null,
    density: 'full',
    fields: FULL_THERMAL_FIELDS,
  },
  {
    id: 'thermal-5x3',
    name: 'Thermal 50 x 30 mm',
    description:
      'One 50 x 30 mm label per feed on a continuous thermal roll: product name, SKU, barcode and price.',
    widthMm: 50,
    heightMm: 30,
    columns: 1,
    rows: 1,
    labelsPerPage: null,
    continuousRoll: true,
    sheet: null,
    density: 'compact',
    fields: COMPACT_THERMAL_FIELDS,
  },
  {
    id: 'thermal-5x25',
    name: 'Thermal 50 x 25 mm',
    description:
      'One 50 x 25 mm label per feed on a continuous thermal roll: product name, barcode and price.',
    widthMm: 50,
    heightMm: 25,
    columns: 1,
    rows: 1,
    labelsPerPage: null,
    continuousRoll: true,
    sheet: null,
    density: 'compact',
    fields: TINY_THERMAL_FIELDS,
  },
  {
    id: 'thermal-4x3',
    name: 'Thermal 40 x 30 mm',
    description:
      'One 40 x 30 mm label per feed on a continuous thermal roll: product name, SKU, barcode and price.',
    widthMm: 40,
    heightMm: 30,
    columns: 1,
    rows: 1,
    labelsPerPage: null,
    continuousRoll: true,
    sheet: null,
    density: 'compact',
    fields: COMPACT_THERMAL_FIELDS,
  },
  {
    id: 'thermal-6x4',
    name: 'Thermal 60 x 40 mm',
    description:
      'One 60 x 40 mm label per feed on a continuous thermal roll: brand, product name, form/pack, SKU, barcode and price.',
    widthMm: 60,
    heightMm: 40,
    columns: 1,
    rows: 1,
    labelsPerPage: null,
    continuousRoll: true,
    sheet: null,
    density: 'full',
    fields: FULL_THERMAL_FIELDS,
  },
];

const TEMPLATE_BY_ID = new Map<BarcodeLabelTemplateId, BarcodeLabelTemplate>(
  BARCODE_LABEL_TEMPLATES.filter(
    (template): template is BarcodeLabelTemplate & { id: BarcodeLabelTemplateId } =>
      template.id !== BARCODE_LABEL_CUSTOM_ID,
  ).map((template) => [template.id, template]),
);

/** Throws for an unknown id so a typo cannot silently print the wrong size. */
export function getBarcodeLabelTemplate(id: BarcodeLabelTemplateId): BarcodeLabelTemplate {
  const template = TEMPLATE_BY_ID.get(id);
  if (!template) throw new Error(`Unknown barcode label template: ${id}`);
  return template;
}

function isValidRange(value: number, min: number, max: number): boolean {
  return Number.isFinite(value) && value >= min && value <= max;
}

export function validateBarcodeCustomSize(
  widthMm: number,
  heightMm: number,
): string | null {
  const limits = BARCODE_LABEL_CUSTOM_LIMITS;
  if (!Number.isFinite(widthMm) || !Number.isFinite(heightMm)) {
    return 'Enter a width and height in millimetres.';
  }
  if (!isValidRange(widthMm, limits.minWidthMm, limits.maxWidthMm)) {
    return `Width must be between ${limits.minWidthMm} and ${limits.maxWidthMm} mm.`;
  }
  if (!isValidRange(heightMm, limits.minHeightMm, limits.maxHeightMm)) {
    return `Height must be between ${limits.minHeightMm} and ${limits.maxHeightMm} mm.`;
  }
  return null;
}

function clampDimension(value: number, min: number, max: number, fallback: number): number {
  const safe = Number.isFinite(value) ? value : fallback;
  const clamped = Math.min(max, Math.max(min, safe));
  return Math.round(clamped * 10) / 10;
}

/**
 * Build a continuous-roll label for an operator-entered width x height. The
 * selected layout/fields follow the available space so small stickers do not
 * receive fields that cannot fit.
 */
export function createCustomBarcodeLabelTemplate(
  widthMm: number,
  heightMm: number,
): BarcodeLabelTemplate {
  const limits = BARCODE_LABEL_CUSTOM_LIMITS;
  const width = clampDimension(widthMm, limits.minWidthMm, limits.maxWidthMm, 50);
  const height = clampDimension(heightMm, limits.minHeightMm, limits.maxHeightMm, 30);
  const isCompact = width < 45 || height < 35;
  const fields =
    height < 28 || width < 38
      ? TINY_THERMAL_FIELDS
      : isCompact
        ? COMPACT_THERMAL_FIELDS
        : FULL_THERMAL_FIELDS;
  return {
    id: BARCODE_LABEL_CUSTOM_ID,
    name: `Custom ${width} x ${height} mm`,
    description: `One ${width} x ${height} mm label per feed on a continuous thermal roll.`,
    widthMm: width,
    heightMm: height,
    columns: 1,
    rows: 1,
    labelsPerPage: null,
    continuousRoll: true,
    sheet: null,
    density: isCompact ? 'compact' : 'full',
    fields,
  };
}

export function resolveBarcodeLabelTemplate(
  id: BarcodeLabelSelectionId,
  custom: { widthMm?: number | undefined; heightMm?: number | undefined } = {},
): BarcodeLabelTemplate {
  if (id === BARCODE_LABEL_CUSTOM_ID) {
    return createCustomBarcodeLabelTemplate(custom.widthMm ?? 50, custom.heightMm ?? 30);
  }
  return getBarcodeLabelTemplate(id);
}

/** Inner safe area so content never touches the sticker edge. */
export function barcodeLabelPaddingMm(template: BarcodeLabelTemplate): number {
  return template.density === 'compact' ? 1.2 : 1.6;
}

/** "63.5 x 33.9 mm" */
export function barcodeLabelSize(template: BarcodeLabelTemplate): string {
  return `${template.widthMm} x ${template.heightMm} mm`;
}

/** Human-readable field list, e.g. "Product name, Barcode, SKU, Price". */
export function barcodeLabelFields(template: BarcodeLabelTemplate): string {
  return template.fields.map((field) => BARCODE_LABEL_FIELD_LABELS[field]).join(', ');
}

/** Short summary used under the template switch and in docs. */
export function barcodeLabelTemplateSummary(template: BarcodeLabelTemplate): string {
  const layout = template.continuousRoll
    ? 'continuous roll, one label per feed'
    : `${template.labelsPerPage} labels per A4 sheet (${template.columns} x ${template.rows})`;
  return `${barcodeLabelSize(template)} - ${layout}. Fields: ${barcodeLabelFields(template)}.`;
}

export function barcodeLabelHasField(
  template: BarcodeLabelTemplate,
  field: BarcodeLabelField,
): boolean {
  return template.fields.includes(field);
}

/**
 * Print CSS for one thermal sticker per page. Keeps the page, root and sticker
 * wrapper locked to the template size with zero margins so browser defaults
 * cannot push content onto the next sticker.
 */
export function thermalBarcodePrintStyles(
  template: BarcodeLabelTemplate,
  printRootClass: string,
): string {
  const { widthMm, heightMm } = template;
  return `
    @page { size: ${widthMm}mm ${heightMm}mm; margin: 0; }
    html, body { margin: 0 !important; padding: 0 !important; background: #ffffff !important; }
    body > *:not(.${printRootClass}) { display: none !important; }
    .${printRootClass} {
      display: block !important;
      position: static !important;
      overflow: visible !important;
      margin: 0 !important;
      padding: 0 !important;
      width: auto !important;
      height: auto !important;
      background: #ffffff !important;
    }
    .barcode-thermal-label {
      width: ${widthMm}mm !important;
      height: ${heightMm}mm !important;
      margin: 0 !important;
      padding: 0 !important;
      overflow: hidden !important;
      break-after: page;
      page-break-after: always;
      break-inside: avoid;
      page-break-inside: avoid;
      line-height: 0;
    }
    .barcode-thermal-label:last-child { break-after: auto; page-break-after: auto; }
    .barcode-thermal-label .barcode-label {
      width: ${widthMm}mm !important;
      height: ${heightMm}mm !important;
      margin: 0 !important;
      border: 0 !important;
      overflow: hidden !important;
      line-height: 1.15;
    }
  `;
}
