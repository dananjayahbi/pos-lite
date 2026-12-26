'use client';

import { useState, useCallback, useEffect } from 'react';
import { useForm } from 'react-hook-form';
import { standardSchemaResolver } from '@hookform/resolvers/standard-schema';
import { Truck } from 'lucide-react';
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetDescription,
} from '@/components/ui/sheet';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { toast } from 'sonner';
import {
  CreateSupplierSchema,
  type CreateSupplierInput,
} from '@/lib/validators/supplier.validators';

// ── Types ────────────────────────────────────────────────────────────────────

export interface SupplierFromAPI {
  id: string;
  name: string;
  contactName?: string | null;
  phone: string;
  whatsappNumber?: string | null;
  email?: string | null;
  address?: string | null;
  leadTimeDays: number;
  notes?: string | null;
}

/** Create/update both return the soft duplicate-name flag (ARGUS #235). */
interface SupplierMutationResult {
  duplicateName?: boolean;
}

interface SupplierSheetProps {
  supplier?: SupplierFromAPI | undefined;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSuccess: (supplier?: SupplierFromAPI) => void;
}

// ── Form values ──────────────────────────────────────────────────────────────

const toFormValues = (supplier?: SupplierFromAPI): CreateSupplierInput => ({
  name: supplier?.name ?? '',
  contactName: supplier?.contactName ?? undefined,
  phone: supplier?.phone ?? '',
  whatsappNumber: supplier?.whatsappNumber ?? undefined,
  email: supplier?.email ?? undefined,
  address: supplier?.address ?? undefined,
  leadTimeDays: supplier?.leadTimeDays ?? 7,
  notes: supplier?.notes ?? undefined,
});

// ── Component ────────────────────────────────────────────────────────────────

export function SupplierSheet({ supplier, open, onOpenChange, onSuccess }: SupplierSheetProps) {
  const isEditing = !!supplier;
  const [submitting, setSubmitting] = useState(false);

  const {
    register,
    handleSubmit,
    reset,
    formState: { errors },
  } = useForm<CreateSupplierInput>({
    resolver: standardSchemaResolver(CreateSupplierSchema),
    defaultValues: toFormValues(supplier),
  });

  // BUG-34 (M06-04): useForm captures defaultValues once at mount, but the
  // sheet stays mounted for the page lifetime, so the FIRST edit-open showed
  // blank fields. Re-apply the current supplier's values on every open (and
  // whenever the selected supplier changes while mounted); create mode
  // (no supplier) resets to empty.
  useEffect(() => {
    if (open) {
      reset(toFormValues(supplier));
    }
  }, [open, supplier, reset]);

  const handleOpenChange = useCallback(
    (nextOpen: boolean) => {
      if (!nextOpen) {
        reset(toFormValues(supplier));
      }
      onOpenChange(nextOpen);
    },
    [onOpenChange, reset, supplier],
  );

  const onSubmit = async (data: CreateSupplierInput) => {
    setSubmitting(true);
    try {
      const url = isEditing
        ? `/api/store/suppliers/${supplier.id}`
        : '/api/store/suppliers';
      const method = isEditing ? 'PATCH' : 'POST';

      const res = await fetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data),
      });

      const json = await res.json();

      if (!json.success) {
        toast.error(json.error?.message ?? 'Something went wrong');
        return;
      }

      // ARGUS #235: the write succeeded, but a same-name live supplier is a
      // soft warning the operator must see instead of a plain success toast.
      const result = json.data as (SupplierFromAPI & SupplierMutationResult) | undefined;
      if (result?.duplicateName) {
        toast.warning(
          `${data.name} saved - another live supplier already uses this name. Check for duplicates.`,
        );
      } else {
        toast.success(isEditing ? 'Supplier updated' : 'Supplier created');
      }
      handleOpenChange(false);
      onSuccess(result);
    } catch {
      toast.error('Network error');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Sheet open={open} onOpenChange={handleOpenChange}>
      <SheetContent className="flex w-full flex-col gap-0 overflow-hidden p-0 data-[side=right]:sm:max-w-xl">
        <SheetHeader className="shrink-0 border-b border-sand/60 bg-linen/40 px-6 py-5 pr-14">
          <div className="flex items-center gap-3">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-terracotta/10 text-terracotta">
              <Truck className="h-5 w-5" aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <SheetTitle className="font-display text-lg text-espresso">
                {isEditing ? 'Edit Supplier' : 'Add Supplier'}
              </SheetTitle>
              <SheetDescription className="font-body text-xs text-mist-ink">
                {isEditing
                  ? 'Update supplier contact and supply details.'
                  : 'Add a supplier to use in purchase orders.'}
              </SheetDescription>
            </div>
          </div>
        </SheetHeader>

        <form onSubmit={handleSubmit(onSubmit)} className="flex min-h-0 flex-1 flex-col">
          <div className="flex-1 space-y-6 overflow-y-auto px-6 py-5">
            {/* Contact information */}
            <section className="space-y-4">
              <p className="font-body text-[11px] font-semibold uppercase tracking-wider text-mist-ink">
                Contact Information
              </p>

              <div className="space-y-1.5">
                <Label htmlFor="name" className="font-body text-sm text-espresso">
                  Name *
                </Label>
                <Input
                  id="name"
                  {...register('name')}
                  placeholder="Supplier name"
                  className="border-sand bg-white"
                />
                {errors.name && <p className="text-xs text-red-600">{errors.name.message}</p>}
              </div>

              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="contactName" className="font-body text-sm text-espresso">
                    Contact Person
                  </Label>
                  <Input
                    id="contactName"
                    {...register('contactName')}
                    placeholder="Contact person name"
                    className="border-sand bg-white"
                  />
                  {errors.contactName && (
                    <p className="text-xs text-red-600">{errors.contactName.message}</p>
                  )}
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="phone" className="font-body text-sm text-espresso">
                    Phone *
                  </Label>
                  <Input
                    id="phone"
                    {...register('phone')}
                    placeholder="+94XXXXXXXXX or 07XXXXXXXX"
                    className="border-sand bg-white"
                  />
                  {errors.phone && <p className="text-xs text-red-600">{errors.phone.message}</p>}
                </div>
              </div>

              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="whatsappNumber" className="font-body text-sm text-espresso">
                    WhatsApp Number
                  </Label>
                  <Input
                    id="whatsappNumber"
                    {...register('whatsappNumber')}
                    placeholder="+94XXXXXXXXX or 07XXXXXXXX"
                    className="border-sand bg-white"
                  />
                  <p className="text-xs text-mist-ink">Leave blank to use the same as Phone</p>
                  {errors.whatsappNumber && (
                    <p className="text-xs text-red-600">{errors.whatsappNumber.message}</p>
                  )}
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="email" className="font-body text-sm text-espresso">
                    Email
                  </Label>
                  <Input
                    id="email"
                    type="email"
                    {...register('email')}
                    placeholder="email@example.com"
                    className="border-sand bg-white"
                  />
                  {errors.email && <p className="text-xs text-red-600">{errors.email.message}</p>}
                </div>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="address" className="font-body text-sm text-espresso">
                  Address
                </Label>
                <Textarea
                  id="address"
                  {...register('address')}
                  placeholder="Supplier address"
                  rows={2}
                  className="border-sand bg-white"
                />
                {errors.address && <p className="text-xs text-red-600">{errors.address.message}</p>}
              </div>
            </section>

            {/* Supply preferences */}
            <section className="space-y-4 border-t border-sand/60 pt-5">
              <p className="font-body text-[11px] font-semibold uppercase tracking-wider text-mist-ink">
                Supply Preferences
              </p>

              <div className="grid gap-4 sm:grid-cols-[160px_minmax(0,1fr)]">
                <div className="space-y-1.5">
                  <Label htmlFor="leadTimeDays" className="font-body text-sm text-espresso">
                    Lead Time (days)
                  </Label>
                  <Input
                    id="leadTimeDays"
                    type="number"
                    {...register('leadTimeDays', {
                      // BUG-33 (M06-03): valueAsNumber turns an empty input into
                      // NaN, which the resolver rejects with a raw message. Do the
                      // same numeric coercion via setValueAs, mapping empty or
                      // invalid input to undefined so .optional() passes and the
                      // API default (7) applies. (valueAsNumber takes precedence
                      // over setValueAs in RHF, so it must not be combined.)
                      setValueAs: (value) => {
                        if (value === '' || value === null || value === undefined) {
                          return undefined;
                        }
                        const n = typeof value === 'number' ? value : Number(value);
                        return Number.isNaN(n) ? undefined : n;
                      },
                    })}
                    placeholder="7"
                    min={1}
                    max={365}
                    className="border-sand bg-white"
                  />
                  <p className="text-xs text-mist-ink">Default delivery lead time in days</p>
                  {errors.leadTimeDays && (
                    <p className="text-xs text-red-600">{errors.leadTimeDays.message}</p>
                  )}
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="notes" className="font-body text-sm text-espresso">
                    Notes
                  </Label>
                  <Textarea
                    id="notes"
                    {...register('notes')}
                    placeholder="Additional notes"
                    rows={3}
                    className="border-sand bg-white"
                  />
                  {errors.notes && <p className="text-xs text-red-600">{errors.notes.message}</p>}
                </div>
              </div>
            </section>
          </div>

          {/* Footer actions */}
          <div className="flex shrink-0 flex-col-reverse gap-2 border-t border-sand/60 bg-linen/30 px-6 py-4 sm:flex-row sm:justify-end">
            <Button
              type="button"
              variant="outline"
              className="border-sand text-espresso sm:min-w-24"
              onClick={() => handleOpenChange(false)}
              disabled={submitting}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              disabled={submitting}
              className="bg-espresso text-pearl hover:bg-espresso/90 sm:min-w-40"
            >
              {submitting ? 'Saving…' : isEditing ? 'Update Supplier' : 'Create Supplier'}
            </Button>
          </div>
        </form>
      </SheetContent>
    </Sheet>
  );
}
