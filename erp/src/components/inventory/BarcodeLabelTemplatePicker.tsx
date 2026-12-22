'use client';

import { useId } from 'react';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  BARCODE_LABEL_CUSTOM_ID,
  BARCODE_LABEL_TEMPLATES,
  barcodeLabelTemplateSummary,
  type BarcodeLabelSelectionId,
  type BarcodeLabelTemplate,
} from '@/lib/barcode-label-templates.core';

interface BarcodeLabelTemplatePickerProps {
  templateId: BarcodeLabelSelectionId;
  onTemplateIdChange: (id: BarcodeLabelSelectionId) => void;
  template: BarcodeLabelTemplate;
  customWidthMm: string;
  customHeightMm: string;
  onCustomWidthChange: (value: string) => void;
  onCustomHeightChange: (value: string) => void;
  customSizeError: string | null;
  layout?: 'row' | 'column';
  testIdPrefix?: string;
}

export function BarcodeLabelTemplatePicker({
  templateId,
  onTemplateIdChange,
  template,
  customWidthMm,
  customHeightMm,
  onCustomWidthChange,
  onCustomHeightChange,
  customSizeError,
  layout = 'row',
  testIdPrefix = 'barcode-template',
}: BarcodeLabelTemplatePickerProps) {
  const idPrefix = useId();
  const isCustom = templateId === BARCODE_LABEL_CUSTOM_ID;
  const isRow = layout === 'row';

  return (
    <div
      className={
        isRow
          ? 'flex flex-wrap items-center gap-2 rounded-lg border border-sand/40 bg-pearl px-3 py-2'
          : 'flex flex-col gap-2'
      }
    >
      <span className="font-body text-xs font-medium text-espresso">Label template</span>
      <div className={isRow ? 'flex flex-wrap items-center gap-2' : 'flex flex-col gap-2'}>
        {BARCODE_LABEL_TEMPLATES.map((option) => (
          <button
            key={option.id}
            type="button"
            aria-pressed={option.id === templateId}
            data-testid={`${testIdPrefix}-${option.id}`}
            onClick={() => onTemplateIdChange(option.id)}
            className={`rounded-md px-3 py-1.5 text-left font-body text-xs transition-colors ${
              option.id === templateId
                ? 'bg-espresso text-pearl'
                : 'border border-sand bg-pearl text-espresso hover:bg-sand/20'
            }`}
          >
            {option.name}
          </button>
        ))}
        <button
          type="button"
          aria-pressed={isCustom}
          data-testid={`${testIdPrefix}-custom`}
          onClick={() => onTemplateIdChange(BARCODE_LABEL_CUSTOM_ID)}
          className={`rounded-md px-3 py-1.5 text-left font-body text-xs transition-colors ${
            isCustom
              ? 'bg-espresso text-pearl'
              : 'border border-sand bg-pearl text-espresso hover:bg-sand/20'
          }`}
        >
          Custom size
        </button>
      </div>

      {isCustom && (
        <div className={`flex flex-wrap items-end gap-2 ${isRow ? '' : 'mt-1'}`}>
          <div>
            <Label
              htmlFor={`${idPrefix}-width`}
              className="text-espresso mb-1 block font-body text-[11px]"
            >
              Width (mm)
            </Label>
            <Input
              id={`${idPrefix}-width`}
              type="number"
              inputMode="decimal"
              min={25}
              max={120}
              step="0.5"
              value={customWidthMm}
              onChange={(event) => onCustomWidthChange(event.target.value)}
              className="h-8 w-24 text-sm"
            />
          </div>
          <div>
            <Label
              htmlFor={`${idPrefix}-height`}
              className="text-espresso mb-1 block font-body text-[11px]"
            >
              Height (mm)
            </Label>
            <Input
              id={`${idPrefix}-height`}
              type="number"
              inputMode="decimal"
              min={20}
              max={160}
              step="0.5"
              value={customHeightMm}
              onChange={(event) => onCustomHeightChange(event.target.value)}
              className="h-8 w-24 text-sm"
            />
          </div>
        </div>
      )}

      <span className={`font-body text-xs text-mist-ink ${isRow ? 'w-full' : ''}`}>
        {barcodeLabelTemplateSummary(template)}
      </span>
      {customSizeError && (
        <span
          role="alert"
          className={`font-body text-xs text-[#9B2226] ${isRow ? 'w-full' : ''}`}
        >
          {customSizeError}
        </span>
      )}
    </div>
  );
}
