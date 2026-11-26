'use client';

import { Button } from '@/components/ui/button';
import { ShippingLabel, printSampleSheet } from './ShippingLabel';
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
            A4 landscape · 2 waybills per sheet · 148.5 × 210 mm each.
          </p>
          <p className="mt-1 text-xs text-sand-ink">
            Sender rows use the Store Profile branding shown here, not the saved
            template, so the preview matches the printed label.
          </p>
        </div>
        <Button
          size="sm"
          variant="outline"
          onClick={() => printSampleSheet(template)}
          disabled={!canPrintSample}
          title={
            canPrintSample
              ? undefined
              : 'Add a business name and phone number in the Store Profile to print a sample.'
          }
        >
          Print 2-up sample
        </Button>
      </div>
      {!canPrintSample && (
        <p role="status" className="text-xs text-amber-700">
          Unfinished design — add the sender name and contact in the Store Profile to enable the
          sample print.
        </p>
      )}
      <div className="overflow-x-auto rounded-lg border border-dashed border-sand/50 bg-white/50 p-4">
        {/* Scaled down so the full A5-sized waybill fits the editor column. */}
        <div className="mx-auto h-[168mm] w-[118.8mm]">
          <div className="h-[210mm] w-[148.5mm] origin-top-left scale-[0.8] bg-white shadow-sm">
            <ShippingLabel
              template={template}
              address={SAMPLE_ADDRESS}
              delivery={SAMPLE_DELIVERY}
              waybillId={SAMPLE_DELIVERY.waybill}
            />
          </div>
        </div>
      </div>
    </div>
  );
}
