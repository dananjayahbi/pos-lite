'use client';

import { useState } from 'react';
import Link from 'next/link';
import { Loader2 } from 'lucide-react';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { labelTemplateProvenance } from './labelTemplateState';
import type { DeliveryLabelTemplate, LabelTemplateMeta } from '@/types/delivery-label';

interface LabelTemplateFormProps {
  template: DeliveryLabelTemplate;
  meta?: LabelTemplateMeta | null;
  /** True when a saved override exists that a reset would discard. */
  canReset?: boolean;
  /** True when any saved template override exists (even a legacy one). */
  hasSavedOverride?: boolean;
  isResetting?: boolean;
  onReset?: () => void;
}

function SenderValue({ label, value }: { label: string; value: string }) {
  return (
    <div className="space-y-1">
      <p className="text-sm font-medium text-espresso">{label}</p>
      <p className={value ? 'text-sm text-espresso/70' : 'text-sm text-red-600'}>
        {value || 'Not configured'}
      </p>
    </div>
  );
}

/**
 * ARGUS #301 - the sender is the audited Store Profile. The old editable
 * brand/contact fields could print a stale business name, so this panel is now
 * read-only and points staff at the single source of truth.
 *
 * ARGUS #305 - with no editable sender there is no unsaved edit to lose, but a
 * reset must still be explicit: it now asks for confirmation.
 */
export function LabelTemplateForm({
  template,
  meta,
  canReset = false,
  hasSavedOverride = false,
  isResetting = false,
  onReset,
}: LabelTemplateFormProps) {
  const [confirmingReset, setConfirmingReset] = useState(false);

  return (
    <div className="space-y-6">
      <Card className="border-mist">
        <CardHeader>
          <CardTitle className="font-display text-espresso">Sender details</CardTitle>
          <CardDescription>
            The logo, business name, address and contact printed on the 4 × 6 in waybill all come
            from the Store Profile, so the sticker always shows the audited business.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-5">
          <SenderValue
            label="Business logo"
            value={template.logoUrl ? 'Using the Store Profile logo' : 'No logo uploaded'}
          />
          <SenderValue label="Business name (header and FROM)" value={template.brandName} />
          <SenderValue label="Sender contact" value={template.fromContact} />
          <SenderValue label="Pickup address" value={template.pickupAddress ?? ''} />

          <p className="rounded-md border border-mist/60 bg-linen/40 px-3 py-2 text-xs text-sand-ink">
            {template.brandName && template.fromContact
              ? template.logoUrl
                ? 'The logo is trimmed of blank canvas when printed. The pickup address prints only when it is set in the Store Profile.'
                : 'Upload your logo in the Store Profile to replace the initials in the sticker header.'
              : 'The waybill cannot print until the Store Profile has a business name and phone number.'}
          </p>

          <p className="text-xs text-sand-ink" data-testid="label-template-provenance">
            {labelTemplateProvenance(meta, hasSavedOverride)}
          </p>

          <div className="flex flex-wrap items-center gap-3">
            <Link href="/settings/store" className="text-sm underline hover:text-terracotta">
              Edit Store Profile
            </Link>
            {canReset && onReset && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="border-mist"
                onClick={() => setConfirmingReset(true)}
                disabled={isResetting}
                aria-busy={isResetting}
              >
                {isResetting ? (
                  <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                ) : null}
                {isResetting ? 'Resetting…' : 'Reset to default'}
              </Button>
            )}
          </div>

          {confirmingReset && onReset && (
            <div
              role="alertdialog"
              aria-label="Confirm template reset"
              className="space-y-3 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900"
            >
              <p className="font-medium">Reset the saved waybill template?</p>
              <p className="text-xs">
                This discards the saved template override. Sender details still come from the
                Store Profile, so the printed label keeps the business name and contact.
              </p>
              <div className="flex flex-wrap justify-end gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setConfirmingReset(false)}
                  disabled={isResetting}
                >
                  Cancel
                </Button>
                <Button
                  type="button"
                  size="sm"
                  onClick={() => {
                    setConfirmingReset(false);
                    onReset();
                  }}
                  disabled={isResetting}
                  data-testid="label-template-reset-confirm"
                >
                  Yes, reset
                </Button>
              </div>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
