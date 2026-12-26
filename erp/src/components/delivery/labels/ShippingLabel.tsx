'use client';

import Barcode from 'react-barcode';
import { useState, type ReactNode } from 'react';
import { renderPrintOverlay } from '@/lib/print-overlay';
import {
  buildWaybillAddress,
  buildWaybillDescription,
  dedupeLocality,
  formatWaybillAmount,
  formatWaybillContacts,
  formatWaybillDate,
  formatWaybillItem,
  formatWaybillSenderAddress,
  waybillBarcodeValue,
  waybillLogoSrc,
} from '@/lib/delivery/waybill';
import type { DeliveryLabelTemplate } from '@/types/delivery-label';
import { collectableCodAmount } from '@/lib/delivery/cod';
import { waybillRecipientPrintDecision } from '@/lib/delivery/waybillCompleteness';
import { buildSampleLabelProps } from './sampleLabel';

interface Address {
  fullName: string;
  phone: string;
  phone2?: string | null | undefined;
  addressLine1: string;
  addressLine2?: string | null | undefined;
  cityName?: string | null | undefined;
  districtName?: string | null | undefined;
  postalCode?: string | null | undefined;
}

interface DeliveryLike {
  orderRef: string;
  codAmount: string | number;
  codCollectableAmount?: string | number | null | undefined;
  shippingFee?: string | number | null | undefined;
  paymentStatus?: string | null | undefined;
  itemCount?: number | undefined;
  totalWeightKg?: string | number | null | undefined;
  /** Ordered lines; the summary is printed under CONTENTS. */
  lines?: WaybillLineLike[] | undefined;
  deliveredAt?: string | null | undefined;
  dispatchedAt?: string | null | undefined;
  createdAt?: string | null | undefined;
}

interface WaybillLineLike {
  productNameSnapshot?: string | null | undefined;
  skuSnapshot?: string | null | undefined;
}

interface ShippingLabelProps {
  template: DeliveryLabelTemplate;
  address: Address;
  delivery: DeliveryLike;
  waybillId?: string | null;
}

/**
 * The minimal delivery shape needed to print a label. Satisfied by both
 * `DeliveryDetail` and `DeliveryListItem`.
 */
interface LabelDeliveryLike {
  orderRef: string;
  codAmount?: string | number | null;
  codCollectableAmount?: string | number | null;
  shippingFee?: string | number | null;
  paymentStatus?: string | null;
  itemCount?: number | null;
  totalWeightKg?: string | number | null;
  waybill?: string | null;
  lines?: WaybillLineLike[] | null;
  deliveredAt?: string | null;
  dispatchedAt?: string | null;
  createdAt?: string | null;
  address?: Partial<Address> | null;
  shipments?: { waybillId?: string | null }[];
}

/** One die-cut courier sticker per page. */
export const WAYBILL_PER_SHEET = 1;
export const WAYBILL_WIDTH_IN = 4;
export const WAYBILL_HEIGHT_IN = 6;
export const WAYBILL_WIDTH_MM = 101.6;
export const WAYBILL_HEIGHT_MM = 152.4;

/** The sticker is printed with Roboto Condensed; next/font exposes it as a variable. */
const LABEL_FONT_FAMILY = "var(--font-label), 'Roboto Condensed', Arial, sans-serif";
const LABEL_MICRO = 'text-[11px] font-bold uppercase leading-none tracking-[0.07em]';

function businessInitials(name: string): string {
  return (
    name
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((part) => part[0]?.toUpperCase() ?? '')
      .join('') || 'RW'
  );
}

/**
 * Trans Express 4 × 6 in portrait waybill sticker.
 *
 * Layout mirrors the courier's printed sticker: Store Profile logo + business
 * name, order/waybill reference block, centred Code 128 barcode, bold delivery
 * block, outlined COD panel, CONTENTS with a large blank field, and the sender
 * / order-date / courier footer anchored to the bottom. All sender identity is
 * resolved from the Store Profile; nothing from another business is bundled.
 */
export function ShippingLabel({ template, address, delivery, waybillId }: ShippingLabelProps) {
  const fullAddress = buildWaybillAddress(address);
  const locality = dedupeLocality(address.cityName, address.districtName, ', ');
  const contact = formatWaybillContacts(address.phone, address.phone2);

  const barcodeValue = waybillBarcodeValue({ waybillId });
  const contents = buildWaybillDescription({
    itemCount: delivery.itemCount,
    totalWeightKg: delivery.totalWeightKg,
    showItemCount: true,
    showWeight: true,
    itemLabel: (() => {
      const line = delivery.lines?.[0];
      return line ? formatWaybillItem(line.productNameSnapshot, line.skuSnapshot) : '';
    })(),
    fallback: delivery.orderRef,
  });
  // The footer is explicit about ORDER DATE, so use when the order was placed
  // rather than when it happened to be delivered or dispatched.
  const orderDate = formatWaybillDate(delivery.createdAt);
  const codAmount = formatWaybillAmount(collectableCodAmount(delivery).toNumber());
  const senderDetails = [
    formatWaybillSenderAddress(template.pickupAddress),
    template.fromContact.trim(),
  ]
    .filter(Boolean)
    .join(' · ');

  const logoSrc = waybillLogoSrc(template.logoUrl);
  const [failedLogo, setFailedLogo] = useState<string | null>(null);
  const showLogo = Boolean(logoSrc && failedLogo !== logoSrc);

  return (
    <div
      data-testid="waybill-label"
      data-paper-size="4x6in"
      className="flex h-full w-full flex-col overflow-hidden bg-white px-[16px] pb-[3px] text-black"
      style={{ fontFamily: LABEL_FONT_FAMILY }}
    >
      {/* Brand header: tenant logo left, tenant business name right. */}
      <header className="flex h-[59px] shrink-0 items-start justify-between gap-[8px] border-b-[1.5px] border-black">
        <div className="flex h-[57.5px] w-[96px] shrink-0 items-start justify-start overflow-hidden">
          {showLogo && logoSrc ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={logoSrc}
              alt={`${template.brandName || 'Business'} logo`}
              data-testid="waybill-logo"
              draggable={false}
              onError={() => setFailedLogo(logoSrc)}
              className="mt-[11px] h-[44px] w-auto max-w-[96px] object-contain object-left mix-blend-multiply"
            />
          ) : (
            <div
              data-testid="waybill-logo-fallback"
              aria-label={`${template.brandName || 'Business'} monogram`}
              className="mt-[11px] flex h-[42px] w-[58px] items-center justify-center text-[29px] font-bold uppercase leading-none tracking-[0.02em]"
            >
              {businessInitials(template.brandName)}
            </div>
          )}
        </div>
        <p
          data-testid="waybill-business-name"
          className="mt-[22px] min-w-0 break-words text-right text-[17px] font-bold uppercase leading-[1.05]"
        >
          {template.brandName || '-'}
        </p>
      </header>

      {/* Order reference + courier-issued waybill number. Second column starts at 64px. */}
      <section className="shrink-0 border-b-[1.5px] border-black pb-[5px] pt-[5px]">
        <div className="grid grid-cols-[64px_minmax(0,1fr)] items-baseline">
          <span className={LABEL_MICRO}>Order No</span>
          <span
            data-testid="waybill-order-ref"
            className="min-w-0 break-words text-[14px] font-bold leading-[1.05]"
          >
            {delivery.orderRef || '-'}
          </span>
        </div>
        <div className="mt-[4px] grid grid-cols-[64px_minmax(0,1fr)] items-baseline">
          <span className={LABEL_MICRO}>Waybill</span>
          <span
            data-testid="waybill-number"
            className="min-w-0 break-words text-[22px] font-bold leading-none"
          >
            {waybillId?.trim() || '-'}
          </span>
        </div>
      </section>

      {/* Code 128 bars with a plain sans human-readable line underneath. */}
      <section
        data-testid="waybill-barcode"
        className="flex h-[109px] shrink-0 flex-col items-center border-b-[1.5px] border-black pt-[9px]"
      >
        {barcodeValue ? (
          <>
            <div className="leading-[0]">
              <Barcode
                value={barcodeValue}
                width={1.5}
                height={65}
                displayValue={false}
                margin={0}
                background="#ffffff"
                lineColor="#000000"
              />
            </div>
            <p
              data-testid="waybill-barcode-text"
              className="mt-[6px] text-[14px] font-normal leading-none"
            >
              {barcodeValue}
            </p>
          </>
        ) : (
          <div
            data-testid="waybill-draft-stamp"
            className="mt-[13px] flex h-[75px] w-[232px] flex-col items-center justify-center rounded-[1px] border-[1.8px] border-black text-center uppercase"
          >
            <span className="text-[24px] font-bold leading-none tracking-[0.04em]">Draft</span>
            <span className="mt-[5px] text-[11px] font-bold leading-none tracking-[0.08em]">
              No courier waybill
            </span>
          </div>
        )}
      </section>

      {/* Delivery block: name, address, emphasised destination, both phones. */}
      <section className="shrink-0 pt-[7px]">
        <h2 className={LABEL_MICRO}>Deliver To</h2>
        <p
          data-testid="waybill-recipient-name"
          className="mt-[7px] break-words text-[24px] font-bold leading-[1.08]"
        >
          {address.fullName || '-'}
        </p>
        <p
          data-testid="waybill-address"
          className="mt-[1px] break-words text-[20px] font-medium leading-[1.16]"
        >
          {fullAddress || '-'}
        </p>
        {locality && (
          <p
            data-testid="waybill-locality"
            className="mt-[2px] break-words text-[22px] font-semibold leading-[1.06]"
          >
            {locality}
          </p>
        )}
        <p
          data-testid="waybill-contact"
          className="mt-[5px] break-words text-[29px] font-bold leading-[1.02] tracking-[0.005em]"
        >
          {contact || '-'}
        </p>
      </section>

      {/* Outlined COD panel: micro label + currency left, large amount right. */}
      <section
        data-testid="waybill-cod"
        className="mt-[8px] flex h-[48px] shrink-0 items-center justify-between gap-[12px] rounded-[1.5px] border-[1.8px] border-black px-[10px]"
      >
        <div className="flex shrink-0 flex-col justify-center text-[12px] font-bold uppercase leading-[1.2]">
          <span className="tracking-[0.07em]">COD to collect</span>
          <span className="tracking-[0.02em]">· LKR</span>
        </div>
        <span
          data-testid="waybill-cod-amount"
          className="min-w-0 whitespace-nowrap text-right text-[31px] font-bold leading-none tracking-[0.005em]"
        >
          {codAmount}
        </span>
      </section>

      {/* Parcel contents. Long descriptions wrap in the open field. */}
      <section className="shrink-0 pt-[9px]">
        <h2 className={LABEL_MICRO}>Contents</h2>
        <p
          data-testid="waybill-contents"
          className="mt-[6px] break-words pb-[8px] text-[14px] font-bold leading-[1.22]"
        >
          {contents}
        </p>
      </section>

      {/* Flexible blank field keeps the footer at the bottom like the sample sticker. */}
      <div data-testid="waybill-blank-area" className="min-h-[2px] flex-1" aria-hidden="true" />

      <footer className="shrink-0 border-t-[1.5px] border-black pt-[4px] font-semibold">
        <p data-testid="waybill-from" className="text-[11px] leading-[12px]">
          <span className="font-bold">FROM: </span>
          <span className="font-bold">{template.brandName || '-'}</span>
        </p>
        <p data-testid="waybill-sender-details" className="text-[10px] font-normal leading-[12px]">
          {senderDetails || '-'}
        </p>
        <p data-testid="waybill-order-date" className="text-[10px] leading-[13px]">
          <span className="text-[11px] font-bold">ORDER DATE: </span>
          <span className="font-medium">{orderDate}</span>
          <span className="font-medium"> · Trans Express</span>
        </p>
      </footer>
    </div>
  );
}

/** Accepts a full delivery object (detail payload) and derives label props. */
export function toLabelProps(delivery: LabelDeliveryLike): {
  address: Address;
  delivery: DeliveryLike;
  waybillId?: string | null;
} {
  const address = (delivery.address ?? {}) as Partial<Address>;
  const shipment = delivery.shipments?.[0];
  return {
    address: {
      fullName: address.fullName ?? '',
      phone: address.phone ?? '',
      phone2: address.phone2,
      addressLine1: address.addressLine1 ?? '',
      addressLine2: address.addressLine2,
      cityName: address.cityName,
      districtName: address.districtName,
      postalCode: address.postalCode,
    },
    delivery: {
      orderRef: delivery.orderRef ?? '',
      codAmount: delivery.codAmount ?? 0,
      codCollectableAmount: delivery.codCollectableAmount ?? null,
      shippingFee: delivery.shippingFee ?? 0,
      paymentStatus: delivery.paymentStatus ?? null,
      itemCount: delivery.itemCount ?? 1,
      totalWeightKg: delivery.totalWeightKg,
      lines: delivery.lines ?? [],
      deliveredAt: delivery.deliveredAt ?? null,
      dispatchedAt: delivery.dispatchedAt ?? null,
      createdAt: delivery.createdAt ?? null,
    },
    waybillId: delivery.waybill ?? shipment?.waybillId ?? null,
  };
}

/**
 * One portrait 4 × 6 in sticker per page, edge to edge with no printer margin.
 * Multi-label batches simply produce one page per sticker.
 */
const WAYBILL_SHEET_CSS = `@page { size: 4in 6in; margin: 0; }
.shipping-label-print-root { padding: 0 !important; }
.waybill-sheet { display: block; }
.waybill-page {
  width: 4in;
  height: 6in;
  overflow: hidden;
  page-break-inside: avoid;
  break-inside: avoid;
  page-break-after: always;
  break-after: page;
}
.waybill-page:last-child {
  page-break-after: auto;
  break-after: auto;
}`;

/**
 * ARGUS #300: never render a courier-facing waybill with a blank recipient
 * block. The UI disables the buttons and lists the missing fields; this throw
 * protects every remaining caller.
 */
function assertWaybillRecipient(delivery: LabelDeliveryLike): void {
  const decision = waybillRecipientPrintDecision(delivery.address);
  if (!decision.canPrint) {
    throw new Error(`Waybill cannot be printed for ${delivery.orderRef || 'this order'} - ${decision.reason}`);
  }
}

function WaybillPage({ children }: { children: ReactNode }) {
  // Inline dimensions keep the overlay preview a true 4 × 6 in sticker while
  // the print dialog is opening; WAYBILL_SHEET_CSS enforces the same size and
  // page breaks for print output.
  return (
    <div
      className="waybill-page"
      style={{
        width: `${WAYBILL_WIDTH_IN}in`,
        height: `${WAYBILL_HEIGHT_IN}in`,
        overflow: 'hidden',
      }}
    >
      {children}
    </div>
  );
}

/**
 * Renders a real delivery's label into a print overlay. Only the label is
 * printed; the rest of the app is hidden via injected print CSS.
 */
export function printShippingLabel(delivery: LabelDeliveryLike, template: DeliveryLabelTemplate): void {
  if (!template.brandName?.trim()) {
    throw new Error('Waybill template is not loaded - the sender identity is missing');
  }
  assertWaybillRecipient(delivery);
  renderPrintOverlay(
    <div className="waybill-sheet">
      <WaybillPage>
        <ShippingLabel template={template} {...toLabelProps(delivery)} />
      </WaybillPage>
    </div>,
    { printStyles: WAYBILL_SHEET_CSS },
  );
}

/** Renders a sample sticker (from the designer) into the print overlay. */
export function printSampleLabel(template: DeliveryLabelTemplate): void {
  const props = buildSampleLabelProps(template);
  renderPrintOverlay(
    <div className="waybill-sheet">
      <WaybillPage>
        <ShippingLabel {...props} />
      </WaybillPage>
    </div>,
    { printStyles: WAYBILL_SHEET_CSS },
  );
}

/**
 * @deprecated The waybill is a single 4 × 6 in sticker now; kept as an alias
 * for older callers of the previous two-up designer print.
 */
export function printSampleSheet(template: DeliveryLabelTemplate): void {
  printSampleLabel(template);
}

/**
 * Renders multiple deliveries' labels in a single print overlay. Every label
 * is its own 4 × 6 in sticker page, so a batch never scales two labels onto A4.
 */
export function printShippingLabels(
  deliveries: LabelDeliveryLike[],
  template: DeliveryLabelTemplate,
): void {
  if (deliveries.length === 0) return;
  if (!template.brandName?.trim()) {
    throw new Error('Waybill template is not loaded - the sender identity is missing');
  }

  const blocked = deliveries
    .map((delivery) => ({
      delivery,
      decision: waybillRecipientPrintDecision(delivery.address),
    }))
    .filter(({ decision }) => !decision.canPrint);
  if (blocked.length > 0) {
    const details = blocked
      .slice(0, 3)
      .map(
        ({ delivery, decision }) =>
          `${delivery.orderRef || 'order'} (${decision.missing.join(', ')})`,
      )
      .join('; ');
    const more = blocked.length > 3 ? `; +${blocked.length - 3} more` : '';
    throw new Error(
      `Waybill printing blocked for ${blocked.length} order(s): ${details}${more}`,
    );
  }

  renderPrintOverlay(
    <div className="waybill-sheet">
      {deliveries.map((delivery, index) => (
        <WaybillPage key={`${delivery.orderRef}-${index}`}>
          <ShippingLabel template={template} {...toLabelProps(delivery)} />
        </WaybillPage>
      ))}
    </div>,
    { printStyles: WAYBILL_SHEET_CSS },
  );
}

export { WAYBILL_SHEET_CSS };
