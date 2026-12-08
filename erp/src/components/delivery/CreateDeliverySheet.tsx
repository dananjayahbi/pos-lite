'use client';

import Link from 'next/link';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import { standardSchemaResolver } from '@hookform/resolvers/standard-schema';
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  CreateDeliverySchema,
} from '@/lib/validators/delivery.validators';
import { useCreateDelivery, useLocations, useRatePreview } from '@/hooks/delivery';
import { useDeliveryStore } from '@/stores/deliveryStore';
import { formatRupee } from '@/lib/format';
import {
  buildRatePreviewRequest,
  resolveRatePreviewState,
} from '@/lib/delivery/ratePreview.core';

interface CreateDeliverySheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function CreateDeliverySheet({ open, onOpenChange }: CreateDeliverySheetProps) {
  const closeCreate = useDeliveryStore((s) => s.closeCreate);
  const createDelivery = useCreateDelivery();
  const locations = useLocations();

  const {
    register,
    handleSubmit,
    setValue,
    watch,
    formState: { errors },
  } = useForm<z.input<typeof CreateDeliverySchema>, unknown, z.output<typeof CreateDeliverySchema>>({
    resolver: standardSchemaResolver(CreateDeliverySchema),
    defaultValues: {
      itemCount: 1,
      address: {
        fullName: '',
        phone: '',
        phone2: '',
        addressLine1: '',
        addressLine2: '',
        cityName: '',
      },
    },
  });

  const weight = watch('totalWeightKg') as number | undefined;
  const cityId = watch('address.cityId') as number | undefined;
  const cityName = watch('address.cityName') as string | undefined;
  const districtId = watch('address.districtId') as number | undefined;
  const previewRequest = buildRatePreviewRequest({
    weightKg: weight,
    destinationCityId: cityId,
    destinationDistrictId: districtId,
  });
  const ratePreview = useRatePreview(previewRequest);
  const previewState = resolveRatePreviewState({
    request: previewRequest,
    isPending: ratePreview.isPending,
    isError: ratePreview.isError,
    data: ratePreview.data ?? null,
  });
  // ARGUS #288: the COD field is the goods value; shipping is charged on top
  // and collected with it. Show the collectable total so a zero-goods parcel
  // does not look like a zero-COD delivery.
  const goodsValue = Number(watch('codAmount') ?? 0) || 0;
  const estimatedShipping = Number(ratePreview.data?.shippingFee ?? 0) || 0;
  const collectableTotal = goodsValue + estimatedShipping;

  const cities = (locations.data?.cities ?? []) as Array<{
    id: number | null;
    name: string;
  }>;
  const districts = (locations.data?.districts ?? []) as Array<{
    id: number;
    text: string;
  }>;
  const usingFallbackCities = locations.data?.source === 'FALLBACK';
  // ARGUS #1191: districts come only from the synced courier cache. An empty
  // list used to leave a dead dropdown and an estimate that could never resolve.
  const districtsUnavailable = !locations.isLoading && !locations.isError && districts.length === 0;

  const onSubmit = (data: z.output<typeof CreateDeliverySchema>) => {
    createDelivery.mutate(data, { onSuccess: closeCreate });
  };

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="right"
        className="flex w-full flex-col gap-0 overflow-hidden p-0 data-[side=right]:w-full data-[side=right]:sm:max-w-lg"
      >
        <SheetHeader className="border-mist/60 shrink-0 border-b px-5 py-4 pr-12">
          <SheetTitle className="font-display">Create Delivery</SheetTitle>
          <SheetDescription>Create a manual delivery order.</SheetDescription>
        </SheetHeader>

        <form onSubmit={handleSubmit(onSubmit)} className="flex min-h-0 flex-1 flex-col">
          <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-4">
            {locations.isError && (
              <div
                role="alert"
                className="font-body flex flex-wrap items-center justify-between gap-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700"
              >
                <span>
                  Could not load courier locations
                  {locations.error instanceof Error ? `: ${locations.error.message}` : '.'}
                </span>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="border-red-200 bg-white text-red-700 hover:bg-red-100"
                  onClick={() => void locations.refetch()}
                  disabled={locations.isFetching}
                >
                  {locations.isFetching ? 'Retrying…' : 'Retry'}
                </Button>
              </div>
            )}

          {/* Recipient */}
          <div className="space-y-1.5">
            <Label htmlFor="fullName">Recipient Name *</Label>
            <Input id="fullName" {...register('address.fullName')} placeholder="Recipient name" />
            {errors.address?.fullName && (
              <p className="text-sm text-terracotta">{errors.address.fullName.message}</p>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="phone">Phone *</Label>
              <Input id="phone" {...register('address.phone')} placeholder="+94XXXXXXXXX" />
              {errors.address?.phone && (
                <p className="text-sm text-terracotta">{errors.address.phone.message}</p>
              )}
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="phone2">Phone 2</Label>
              <Input id="phone2" {...register('address.phone2')} placeholder="Optional" />
            </div>
          </div>

          {/* Address */}
          <div className="space-y-1.5">
            <Label htmlFor="addressLine1">Address Line 1 *</Label>
            <Input
              id="addressLine1"
              {...register('address.addressLine1')}
              placeholder="Street address"
            />
            {errors.address?.addressLine1 && (
              <p className="text-sm text-terracotta">{errors.address.addressLine1.message}</p>
            )}
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="addressLine2">Address Line 2</Label>
            <Input id="addressLine2" {...register('address.addressLine2')} placeholder="Optional" />
          </div>

          {/* District */}
          <div className="space-y-1.5">
            <Label>District</Label>
            <Select
              value={districtId ? String(districtId) : ''}
              disabled={districts.length === 0}
              onValueChange={(value) => {
                const district = districts.find((d) => String(d.id) === value);
                setValue('address.districtId', district?.id, { shouldValidate: true });
                setValue('address.districtName', district?.text, { shouldValidate: true });
              }}
            >
              <SelectTrigger>
                <SelectValue
                  placeholder={
                    locations.isLoading
                      ? 'Loading districts...'
                      : districtsUnavailable
                        ? 'Districts unavailable'
                        : 'Select district'
                  }
                />
              </SelectTrigger>
              <SelectContent>
                {districts.map((district) => (
                  <SelectItem key={district.id} value={String(district.id)}>
                    {district.text}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {districtsUnavailable ? (
              <p className="text-xs text-amber-800">
                District options need synced Trans Express locations. Sync locations in{' '}
                <Link href="/delivery/settings" className="underline">
                  Courier Settings
                </Link>{' '}
                to estimate district or zone rates before saving.
              </p>
            ) : (
              <p className="text-xs text-espresso/50">
                Optional. Used with the city for district/city zone rates.
              </p>
            )}
          </div>

          {/* City */}
          <div className="space-y-1.5">
            <Label>City *</Label>
            <Select
              value={cityName ?? ''}
              disabled={cities.length === 0}
              onValueChange={(name) => {
                const city = cities.find((c) => c.name === name);
                setValue('address.cityName', name, { shouldValidate: true });
                setValue('address.cityId', city?.id ?? undefined);
              }}
            >
              <SelectTrigger>
                <SelectValue
                  placeholder={
                    locations.isLoading
                      ? 'Loading cities...'
                      : cities.length === 0
                        ? 'Cities unavailable'
                        : 'Select city'
                  }
                />
              </SelectTrigger>
              <SelectContent>
                {cities.map((city) => (
                  <SelectItem key={city.name} value={city.name}>
                    {city.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {usingFallbackCities && (
              <p className="text-xs text-espresso/50">
                Standard city list - sync Trans Express in Courier Settings to use live courier
                cities and zone rates.
              </p>
            )}
            {errors.address?.cityName && (
              <p className="text-sm text-terracotta">{errors.address.cityName.message}</p>
            )}
          </div>

          {/* COD */}
          <div className="space-y-1.5">
            <Label htmlFor="codAmount">Goods value (COD)</Label>
            <Input id="codAmount" type="number" step="0.01" {...register('codAmount')} placeholder="0.00" />
            {errors.codAmount && (
              <p className="text-sm text-terracotta">{errors.codAmount.message}</p>
            )}
            <p className="text-xs text-espresso/60">
              Value of the goods. The shipping fee is added and collected on delivery.
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="itemCount">Item Count</Label>
              <Input id="itemCount" type="number" {...register('itemCount')} />
              {errors.itemCount && (
                <p className="text-sm text-terracotta">{errors.itemCount.message}</p>
              )}
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="totalWeightKg">Total Weight (kg)</Label>
              <Input
                id="totalWeightKg"
                type="number"
                step="0.01"
                {...register('totalWeightKg')}
                placeholder="0.00"
              />
              {errors.totalWeightKg && (
                <p className="text-sm text-terracotta">{errors.totalWeightKg.message}</p>
              )}
            </div>
          </div>

          {/* Rate preview */}
          {previewState === 'incomplete' && (
            <p className="text-espresso/50 text-xs">
              {weight && cityName && !cityId
                ? 'This city has no courier location id, so the fee cannot be estimated. Sync Trans Express locations in Courier Settings; the card default applies until then.'
                : 'Enter a weight and choose a city or district to estimate the shipping fee.'}
            </p>
          )}
          {previewState === 'loading' && (
            <p className="text-espresso/60 text-sm">Calculating shipping estimate...</p>
          )}
          {previewState === 'error' && (
            <div
              role="alert"
              className="border-terracotta/30 bg-terracotta/5 rounded-lg border px-3 py-2 text-sm"
            >
              <p className="text-espresso font-medium">Could not calculate the shipping fee</p>
              <p className="text-espresso/70 mt-1 text-xs">
                {ratePreview.error instanceof Error
                  ? ratePreview.error.message
                  : 'The rate preview request failed.'}
              </p>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="mt-2"
                onClick={() => void ratePreview.refetch()}
                disabled={ratePreview.isFetching}
              >
                {ratePreview.isFetching ? 'Retrying...' : 'Retry estimate'}
              </Button>
            </div>
          )}
          {previewState === 'not-configured' && (
            <div
              role="alert"
              className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900"
            >
              Shipping is not configured for this store. Set an active rate card before creating a
              delivery - the fee cannot be treated as free shipping.
            </div>
          )}
          {previewState === 'ready' && ratePreview.data && (
            <div className="rounded-lg border border-espresso/10 bg-espresso/5 px-3 py-2 text-sm">
              <div>
                <span className="text-espresso/60">Estimated shipping fee: </span>
                <span className="font-medium text-espresso">
                  {formatRupee(ratePreview.data.shippingFee)}
                </span>
              </div>
              <div className="mt-1 border-t border-espresso/10 pt-1">
                <span className="text-espresso/60">Collectable on delivery (goods + shipping): </span>
                <span className="font-medium text-espresso">{formatRupee(collectableTotal)}</span>
              </div>
            </div>
          )}

          {/* Notes */}
          <div className="space-y-1.5">
            <Label htmlFor="notes">Notes</Label>
            <Textarea
              id="notes"
              {...register('notes')}
              placeholder="Any additional notes..."
              rows={3}
            />
            {errors.notes && (
              <p className="text-sm text-terracotta">{errors.notes.message}</p>
            )}
          </div>
          </div>

          <div className="flex shrink-0 flex-wrap justify-end gap-2 border-t border-mist/60 bg-pearl px-5 py-3">
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
              disabled={createDelivery.isPending}
            >
              Cancel
            </Button>
            <Button type="submit" disabled={createDelivery.isPending}>
              {createDelivery.isPending ? 'Creating...' : 'Create Delivery'}
            </Button>
          </div>
        </form>
      </SheetContent>
    </Sheet>
  );
}
