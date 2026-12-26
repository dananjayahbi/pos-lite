'use client';

import { useCallback, useRef } from 'react';

import { Plus, Trash2 } from 'lucide-react';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { formatRupee } from '@/lib/format';

import { PORawMaterialSearchInput, type RawMaterialSearchResult } from './PORawMaterialSearchInput';
import { POVariantSearchInput, variantLabel, type VariantSearchResult } from './POVariantSearchInput';
import { isLineDraftIncomplete, type POLineDraft, type POLineType } from './poTypes';

/**
 * Order-line editor for a purchase order.
 *
 * Each new line is either a Product (variant) or a Raw Material. Product lines
 * keep the existing integer quantity contract; raw-material lines accept a
 * decimal quantity in the material's own unit.
 */
interface POLinesEditorProps {
  lines: POLineDraft[];
  onChange: (lines: POLineDraft[]) => void;
  /** Submit-time errors keyed `lines.<index>.<field>`. */
  errors?: Record<string, string>;
  disabled?: boolean | undefined;
}

export function POLinesEditor({ lines, onChange, errors, disabled }: POLinesEditorProps) {
  const nextKey = useRef(lines.length);

  const addLine = useCallback(
    (lineType: POLineType) => {
      nextKey.current += 1;
      onChange([
        ...lines,
        {
          key: `line-${nextKey.current}`,
          lineType,
          variantId: '',
          rawMaterialId: '',
          label: '',
          unit: '',
          orderedQty: 1,
          ...(lineType === 'RAW_MATERIAL' ? { orderedQtyInput: '1' } : {}),
          expectedCostPrice: 0,
        },
      ]);
    },
    [lines, onChange],
  );

  const updateLine = useCallback(
    (index: number, patch: Partial<POLineDraft>) => {
      onChange(lines.map((line, i) => (i === index ? { ...line, ...patch } : line)));
    },
    [lines, onChange],
  );

  const removeLine = useCallback(
    (index: number) => {
      onChange(lines.filter((_, i) => i !== index));
    },
    [lines, onChange],
  );

  const selectVariant = useCallback(
    (index: number, variant: VariantSearchResult) => {
      const cost = Number.parseFloat(String(variant.costPrice));
      updateLine(index, {
        variantId: variant.id,
        rawMaterialId: '',
        label: variantLabel(variant),
        unit: variant.unitShortLabel ?? '',
        unitAllowDecimal: variant.unitAllowDecimal === true,
        expectedCostPrice: Number.isFinite(cost) ? Math.round(cost * 100) / 100 : 0,
      });
    },
    [updateLine],
  );

  const selectRawMaterial = useCallback(
    (index: number, material: RawMaterialSearchResult) => {
      const cost = Number(material.unitCost);
      updateLine(index, {
        variantId: '',
        rawMaterialId: material.id,
        label: `${material.name} (${material.unitShortLabel})`,
        unit: material.unitShortLabel,
        unitAllowDecimal: true,
        expectedCostPrice: Number.isFinite(cost) ? Math.round(cost * 100) / 100 : 0,
      });
    },
    [updateLine],
  );

  const lastLineIncomplete = isLineDraftIncomplete(lines[lines.length - 1]);
  const addDisabled = Boolean(disabled) || lastLineIncomplete;

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex flex-wrap items-center justify-between gap-2">
          <span>Order Lines</span>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => addLine('PRODUCT')}
              disabled={addDisabled}
              title={lastLineIncomplete ? 'Complete or remove the current line first' : undefined}
            >
              <Plus className="mr-1 h-4 w-4" />
              Add Product
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => addLine('RAW_MATERIAL')}
              disabled={addDisabled}
              title={lastLineIncomplete ? 'Complete or remove the current line first' : undefined}
            >
              <Plus className="mr-1 h-4 w-4" />
              Add Raw Material
            </Button>
          </div>
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        {lines.length === 0 && (
          <p className="py-4 text-center text-sm text-mist-ink">
            No lines added yet. Add a product or raw material to start.
          </p>
        )}
        {lastLineIncomplete ? (
          <p className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 font-body text-xs text-amber-800">
            Complete the last order line (item, quantity and cost) or remove it before adding
            another line.
          </p>
        ) : null}
        {errors?.['lines'] ? <p className="text-sm text-red-600">{errors['lines']}</p> : null}

        {lines.map((line, index) => {
          const isRawMaterial = line.lineType === 'RAW_MATERIAL';
          const lineTotal =
            (Number.isFinite(line.orderedQty) ? line.orderedQty : 0) *
            (Number.isFinite(line.expectedCostPrice) ? line.expectedCostPrice : 0);
          return (
            <div
              key={line.key}
              className="space-y-3 rounded-lg border border-sand/30 bg-pearl/60 p-4"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="flex min-w-0 flex-wrap items-center gap-2">
                  <span className="text-sm font-medium text-espresso">Line {index + 1}</span>
                  <Badge
                    variant="secondary"
                    className={
                      isRawMaterial
                        ? 'bg-terracotta/10 text-terracotta hover:bg-terracotta/10'
                        : 'bg-linen text-espresso hover:bg-linen'
                    }
                  >
                    {isRawMaterial ? 'Raw Material' : 'Product'}
                  </Badge>
                  {line.label ? (
                    <span className="min-w-0 font-body text-sm text-mist-ink">- {line.label}</span>
                  ) : null}
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <span className="font-mono text-xs text-mist-ink">{formatRupee(lineTotal)}</span>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => removeLine(index)}
                    disabled={disabled}
                    aria-label={`Remove line ${index + 1}`}
                  >
                    <Trash2 className="h-4 w-4 text-red-500" />
                  </Button>
                </div>
              </div>

              {isRawMaterial ? (
                line.rawMaterialId === '' ? (
                  <PORawMaterialSearchInput
                    lineNumber={index + 1}
                    onSelect={(material) => selectRawMaterial(index, material)}
                    {...(disabled !== undefined ? { disabled } : {})}
                  />
                ) : null
              ) : line.variantId === '' ? (
                <POVariantSearchInput
                  lineNumber={index + 1}
                  onSelect={(variant) => selectVariant(index, variant)}
                  {...(disabled !== undefined ? { disabled } : {})}
                />
              ) : null}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <Label htmlFor={`po-line-${index}-qty`}>
                    Ordered Qty
                    {line.unit ? ` (${line.unit})` : ''}
                  </Label>
                  <Input
                    id={`po-line-${index}-qty`}
                    type="number"
                    inputMode={isRawMaterial || line.unitAllowDecimal ? 'decimal' : 'numeric'}
                    min={isRawMaterial || line.unitAllowDecimal ? 0.0001 : 1}
                    step={isRawMaterial || line.unitAllowDecimal ? 'any' : 1}
                    value={
                      line.orderedQtyInput ??
                      (Number.isFinite(line.orderedQty) ? String(line.orderedQty) : '')
                    }
                    onChange={(event) => {
                      const text = event.target.value;
                      const parsed =
                        text.trim() === '' ? Number.NaN : Number.parseFloat(text);
                      updateLine(index, {
                        orderedQtyInput: text,
                        orderedQty: Number.isFinite(parsed) ? parsed : Number.NaN,
                      });
                    }}
                    disabled={disabled}
                  />
                  {errors?.[`lines.${index}.orderedQty`] ? (
                    <p className="text-sm text-red-600">{errors[`lines.${index}.orderedQty`]}</p>
                  ) : null}
                </div>
                <div className="space-y-1">
                  <Label htmlFor={`po-line-${index}-cost`}>Expected Cost Price</Label>
                  <Input
                    id={`po-line-${index}-cost`}
                    type="number"
                    step="0.01"
                    min={0}
                    value={Number.isFinite(line.expectedCostPrice) ? line.expectedCostPrice : ''}
                    onChange={(event) =>
                      updateLine(index, { expectedCostPrice: Number.parseFloat(event.target.value) })
                    }
                    disabled={disabled}
                  />
                  {errors?.[`lines.${index}.expectedCostPrice`] ? (
                    <p className="text-sm text-red-600">
                      {errors[`lines.${index}.expectedCostPrice`]}
                    </p>
                  ) : null}
                </div>
              </div>

              {isRawMaterial
                ? errors?.[`lines.${index}.rawMaterialId`]
                  ? (
                      <p className="text-sm text-red-600">
                        {errors[`lines.${index}.rawMaterialId`]}
                      </p>
                    )
                  : null
                : errors?.[`lines.${index}.variantId`]
                  ? (
                      <p className="text-sm text-red-600">{errors[`lines.${index}.variantId`]}</p>
                    )
                  : null}
            </div>
          );
        })}
      </CardContent>
    </Card>
  );
}
