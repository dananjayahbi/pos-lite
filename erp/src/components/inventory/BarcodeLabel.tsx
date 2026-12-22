'use client';

import { useLayoutEffect, useRef, type ReactNode, type RefObject } from 'react';
import Barcode from 'react-barcode';
import { hasPrintableBarcode } from '@/lib/barcode-printing.core';
import {
  barcodeLabelPaddingMm,
  type BarcodeLabelField,
  type BarcodeLabelTemplate,
} from '@/lib/barcode-label-templates.core';
import { barcodeLabelPriceQualifier } from '@/lib/pricing/label-price.core';

// ── Types ────────────────────────────────────────────────────────────────────

interface BarcodeLabelProps {
  template: BarcodeLabelTemplate;
  brandName?: string | null | undefined;
  productName: string;
  sku: string;
  barcode?: string | null | undefined;
  form?: string | null | undefined;
  packSize?: string | null | undefined;
  retailPrice: number;
  /** "incl. VAT" / "incl. SSCL" (VAT exempt is hidden on stickers). */
  priceQualifier?: string | null | undefined;
}

// ── Helpers ──────────────────────────────────────────────────────────────────

function formatPrice(value: number): string {
  return `Rs. ${value.toLocaleString('en-LK', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function productNameBaseFont(template: BarcodeLabelTemplate): number {
  if (template.density === 'compact') return template.widthMm >= 45 ? 10 : 9.5;
  return 11;
}

function fitProductName(card: HTMLDivElement | null): void {
  if (!card) return;
  const name = card.querySelector<HTMLElement>('[data-barcode-product-name]');
  if (!name) return;
  const base = Number(name.dataset.baseFont ?? '10');
  const min = 5.5;
  name.style.fontSize = `${base}px`;
  let size = base;
  while (size > min && card.scrollHeight > card.clientHeight + 0.5) {
    size = Math.max(min, size - 0.25);
    name.style.fontSize = `${size}px`;
  }
}

// ── Component ────────────────────────────────────────────────────────────────

export function BarcodeLabel({
  template,
  brandName,
  productName,
  sku,
  barcode,
  form,
  packSize,
  retailPrice,
  priceQualifier,
}: BarcodeLabelProps) {
  const cardRef = useRef<HTMLDivElement>(null);
  const nameRef = useRef<HTMLDivElement>(null);
  // ARGUS #163: never print the SKU as if it were the catalogue barcode.
  const barcodeValue = hasPrintableBarcode(barcode) ? barcode.trim() : '';
  const hasBarcode = barcodeValue.length > 0;

  const formPackParts: string[] = [];
  if (form) formPackParts.push(`Form: ${form}`);
  if (packSize) formPackParts.push(`Pack: ${packSize}`);
  const formPackText = formPackParts.join(' · ');
  const paddingMm = barcodeLabelPaddingMm(template);

  useLayoutEffect(() => {
    fitProductName(cardRef.current);
  });

  return (
    <div
      ref={cardRef}
      data-testid="barcode-thermal-label-card"
      data-label-density={template.density}
      className="barcode-label"
      style={{
        width: `${template.widthMm}mm`,
        height: `${template.heightMm}mm`,
        boxSizing: 'border-box',
        display: 'flex',
        flexDirection: 'column',
        padding: `${paddingMm}mm`,
        overflow: 'hidden',
        background: '#ffffff',
        color: '#2f2418',
        lineHeight: 1.15,
      }}
    >
      <LabelContent
        template={template}
        nameRef={nameRef}
        brandName={brandName}
        productName={productName}
        sku={sku}
        barcodeValue={barcodeValue}
        hasBarcodeValue={hasBarcode}
        formPackText={formPackText}
        retailPrice={retailPrice}
        priceQualifier={priceQualifier}
      />
    </div>
  );
}

/** On-screen preview wrapper: same mm label, scaled to fit its panel. */
export function BarcodeLabelPreview({
  template,
  children,
  maxWidthPx = 300,
  maxHeightPx = 320,
}: {
  template: BarcodeLabelTemplate;
  children: ReactNode;
  maxWidthPx?: number;
  maxHeightPx?: number;
}) {
  const mmToPx = 96 / 25.4;
  const naturalWidth = template.widthMm * mmToPx;
  const naturalHeight = template.heightMm * mmToPx;
  const scale = Math.min(
    1.5,
    maxWidthPx / Math.max(1, naturalWidth),
    maxHeightPx / Math.max(1, naturalHeight),
  );

  return (
    <div
      style={{
        width: naturalWidth * scale,
        height: naturalHeight * scale,
        flex: '0 0 auto',
      }}
    >
      <div
        style={{
          width: naturalWidth,
          height: naturalHeight,
          transform: `scale(${scale})`,
          transformOrigin: 'top left',
          boxShadow: '0 0 0 1px #3d2c1e',
          background: '#ffffff',
          overflow: 'hidden',
        }}
      >
        {children}
      </div>
    </div>
  );
}

// ── Inner content (shared between preview and print) ─────────────────────────

function LabelContent({
  template,
  nameRef,
  brandName,
  productName,
  sku,
  barcodeValue,
  hasBarcodeValue,
  formPackText,
  retailPrice,
  priceQualifier,
}: {
  template: BarcodeLabelTemplate;
  nameRef: RefObject<HTMLDivElement | null>;
  brandName?: string | null | undefined;
  productName: string;
  sku: string;
  barcodeValue: string;
  hasBarcodeValue: boolean;
  formPackText: string;
  retailPrice: number;
  priceQualifier?: string | null | undefined;
}) {
  const isCompact = template.density === 'compact';
  const shows = (field: BarcodeLabelField) => template.fields.includes(field);
  const showBrand = shows('brand') && Boolean(brandName);
  const showProduct = shows('productName');
  const showSku = shows('sku');
  const showVariant = shows('variant') && formPackText.length > 0;
  const showBarcode = shows('barcode');
  const showPrice = shows('price');
  const nameFont = productNameBaseFont(template);
  const priceFont = isCompact ? (template.widthMm >= 45 ? 13 : 12) : 14;
  const barcodeWidth = isCompact ? 1.1 : 1.2;
  const barcodeHeight = isCompact ? 30 : 42;
  const barcodeMargin = isCompact ? 3 : 4;
  const qualifier = barcodeLabelPriceQualifier(priceQualifier);

  return (
    <>
      {showBrand && (
        <span
          style={{
            fontSize: isCompact ? 7 : 8,
            lineHeight: 1.1,
            textAlign: 'left',
            whiteSpace: 'nowrap',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            flexShrink: 0,
          }}
        >
          {brandName}
        </span>
      )}

      {showBrand && (
        <hr
          style={{
            border: 0,
            borderTop: '1px solid #d6c9b4',
            margin: '0.5mm 0',
            flexShrink: 0,
          }}
        />
      )}

      {showProduct && (
        <div
          ref={nameRef}
          data-barcode-product-name
          data-base-font={nameFont}
          style={{
            fontSize: nameFont,
            lineHeight: 1.1,
            fontWeight: 500,
            textAlign: 'left',
            overflowWrap: 'anywhere',
            wordBreak: 'break-word',
            minWidth: 0,
            flexShrink: 0,
          }}
        >
          {productName}
        </div>
      )}

      {showSku && (
        <div
          style={{
            fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
            fontSize: isCompact ? 8 : 9,
            lineHeight: 1.1,
            marginTop: '0.4mm',
            whiteSpace: 'nowrap',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            flexShrink: 0,
          }}
        >
          <span style={{ color: '#6b5a45' }}>SKU:</span> <span>{sku}</span>
        </div>
      )}

      {showVariant && (
        <span
          style={{
            fontSize: isCompact ? 7.5 : 8,
            lineHeight: 1.1,
            color: '#6b5a45',
            marginTop: '0.2mm',
            whiteSpace: 'nowrap',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            flexShrink: 0,
          }}
        >
          {formPackText}
        </span>
      )}

      {showBarcode && (
        <div
          style={{
            flex: '1 1 0',
            minHeight: isCompact ? 20 : 28,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            overflow: 'hidden',
            marginTop: isCompact ? '0.5mm' : '1mm',
          }}
        >
          {hasBarcodeValue ? (
            <Barcode
              value={barcodeValue}
              format="CODE128"
              width={barcodeWidth}
              height={barcodeHeight}
              displayValue={false}
              margin={barcodeMargin}
              renderer="svg"
              className="barcode-label-svg"
            />
          ) : (
            <span
              style={{
                fontSize: 8,
                color: '#9B2226',
                fontStyle: 'italic',
                textAlign: 'center',
              }}
            >
              SKU only - no barcode
            </span>
          )}
        </div>
      )}

      <div style={{ height: isCompact ? 2 : 4, flexShrink: 0 }} />

      {showPrice && (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'flex-end',
            gap: 4,
            flexShrink: 0,
          }}
        >
          <span
            style={{
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'flex-end',
              lineHeight: 1.05,
              minWidth: 0,
            }}
          >
            <span
              style={{
                fontSize: priceFont,
                fontWeight: 700,
                textAlign: 'right',
                whiteSpace: 'nowrap',
              }}
            >
              {formatPrice(retailPrice)}
            </span>
            {qualifier ? (
              <span
                style={{
                  fontSize: 7,
                  color: '#6b5a45',
                  marginTop: 1,
                  whiteSpace: 'nowrap',
                }}
              >
                {qualifier}
              </span>
            ) : null}
          </span>
        </div>
      )}
    </>
  );
}
