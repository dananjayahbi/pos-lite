'use client';

import { Button } from '@/components/ui/button';
import { ShippingLabel, printSampleLabel } from './ShippingLabel';
import { SAMPLE_ADDRESS, SAMPLE_DELIVERY } from './sampleLabel';
import { canPrintWaybill } from './labelTemplateState';
import type { DeliveryLabelTemplate } from '@/types/delivery-label';

export function LabelPreview({ template }: { template: DeliveryLabelTemplate }) {
  // ARGUS #1206 — a sample waybill with a blank sender contact is not a valid
  // print; block the sample until the Store Profile is complete.
  const canPrintSample = canPrintWaybill('ready', template);

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="text-sm font-medium text-espresso">Live preview</p>
          <p className="text-xs text-sand-ink">
            4 × 6 in portrait sticker · 1 waybill per page · 101.6 × 152.4 mm.
          </p>
          <p className="mt-1 text-xs text-sand-ink">
            Logo, business name and sender rows use the Store Profile branding shown here,
            so the preview matches the printed sticker.
          </p>
        </div>
        <Button
          size="sm"
          variant="outline"
          onClick={() => printSampleLabel(template)}
          disabled={!canPrintSample}
          title={
            canPrintSample
              ? 'Print a sample sticker on 4 × 6 in paper.'
              : 'Add a business name and phone number in the Store Profile to print a sample.'
          }
        >
          Print sample sticker
        </Button>
      </div>
      {!canPrintSample && (
        <p role="status" className="text-xs text-amber-700">
          Unfinished design - add the sender name and contact in the Store Profile to enable the
          sample print.
        </p>
      )}
      <div className="overflow-x-auto rounded-lg border border-dashed border-sand/50 bg-white/50 p-4">
        {/* True 4 × 6 in CSS dimensions (96 px/in); the page is white all the way to the die-cut edge. */}
        <div className="mx-auto h-[576px] w-[384px] max-w-none overflow-hidden bg-white shadow-sm">
          <ShippingLabel
            template={template}
            address={SAMPLE_ADDRESS}
            delivery={SAMPLE_DELIVERY}
            waybillId={SAMPLE_DELIVERY.waybill}
          />
        </div>
      </div>
    </div>
  );
}
