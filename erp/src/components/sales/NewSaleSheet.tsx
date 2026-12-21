'use client';

import { useState, useCallback, useEffect, useRef, useMemo } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Loader2, Minus, Plus, Search, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Sheet, SheetContent, SheetFooter, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { SearchableSelect } from '@/components/ui/searchable-select';
import { useLocations } from '@/hooks/delivery';
import { formatRupee } from '@/lib/format';
import { toYMD } from '@/lib/date-range';
import { CustomerPicker, type PickedCustomer } from '@/components/sales/CustomerPicker';
import { ProductThumbnail, resolveProductThumbnail } from '@/components/sales/ProductThumbnail';
import { saleQueryKey } from '@/components/sales/saleQueryKey';
import { computeManagementSaleTotals } from '@/lib/pricing/managementSaleTotals';
import type { TaxRuleValue } from '@/lib/constants/product-options';
import {
  DEFAULT_LANKA_QR_SETTINGS,
  type LankaQrSettings,
} from '@/lib/payments/lanka-qr-config';

// ── Types ─────────────────────────────────────────────────────────────────────

interface ProductVariant {
  id: string;
  sku: string;
  form: string | null;
  packSize: string | null;
  stockQuantity: number;
  retailPrice: string;
  imageUrls?: string[];
  thumbnailImageUrls?: string[];
}

interface Product {
  id: string;
  name: string;
  /** Product tax rule — drives the tax line the server will charge. */
  taxRule?: TaxRuleValue | null;
  mainImageUrl: string | null;
  mainImageThumbnailUrl?: string | null;
  variants: ProductVariant[];
}

interface CartItem {
  variantId: string;
  productName: string;
  variantDesc: string;
  sku: string;
  unitPrice: number;
  quantity: number;
  discountPercent: number;
  taxRule: TaxRuleValue;
  imageUrl: string | null;
}

type PaymentMethod = 'CASH' | 'CARD' | 'BANK_TRANSFER' | 'LANKAQR' | 'SPLIT';

interface PaymentAccountOption {
  id: string;
  name: string;
  type: 'CASH' | 'BANK' | 'PAYMENT_GATEWAY' | 'COURIER' | 'WALLET' | 'CREDIT_CARD';
  status: 'ACTIVE' | 'CLOSED';
  isDefault: boolean;
}

interface DeliveryAddressForm {
  fullName: string;
  phone: string;
  addressLine1: string;
  addressLine2: string;
  cityName: string;
  districtName: string;
  /** Courier master ids captured from the synced location dropdowns. */
  cityId?: number | undefined;
  districtId?: number | undefined;
  postalCode: string;
}

const EMPTY_DELIVERY_ADDRESS: DeliveryAddressForm = {
  fullName: '',
  phone: '',
  addressLine1: '',
  addressLine2: '',
  cityName: '',
  districtName: '',
  postalCode: '',
};

const PAYMENT_ACCOUNT_TYPE: Record<Exclude<PaymentMethod, 'SPLIT'>, PaymentAccountOption['type']> = {
  CASH: 'CASH',
  CARD: 'CREDIT_CARD',
  BANK_TRANSFER: 'BANK',
  LANKAQR: 'PAYMENT_GATEWAY',
};

const PAYMENT_METHOD_LABEL: Record<PaymentMethod, string> = {
  CASH: 'Cash',
  CARD: 'Card',
  BANK_TRANSFER: 'Bank Transfer',
  LANKAQR: 'LankaQR',
  SPLIT: 'Split',
};

interface NewSaleSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSuccess?: () => void;
}

// ── Component ─────────────────────────────────────────────────────────────────

export function NewSaleSheet({ open, onOpenChange, onSuccess }: NewSaleSheetProps) {
  const qc = useQueryClient();

  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [showDropdown, setShowDropdown] = useState(false);
  const [cart, setCart] = useState<CartItem[]>([]);
  const [cartDiscount, setCartDiscount] = useState('');
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('CASH');
  const [cashReceived, setCashReceived] = useState('');
  const [cardRef, setCardRef] = useState('');
  const [cardAmount, setCardAmount] = useState('');
  const [customer, setCustomer] = useState<PickedCustomer | null>(null);
  const [saleDate, setSaleDate] = useState(() => toYMD(new Date()));
  const [deliveryCharge, setDeliveryCharge] = useState('');
  const [paymentAccountId, setPaymentAccountId] = useState('');
  const [splitAccountId, setSplitAccountId] = useState('');
  const [deliverToCustomer, setDeliverToCustomer] = useState(false);
  const [deliveryAddress, setDeliveryAddress] = useState<DeliveryAddressForm>(
    EMPTY_DELIVERY_ADDRESS,
  );
  const [deliveryWeightKg, setDeliveryWeightKg] = useState('');

  const dropdownRef = useRef<HTMLDivElement>(null);

  const { data: lankaQr = DEFAULT_LANKA_QR_SETTINGS } = useQuery<LankaQrSettings>({
    queryKey: ['payment-settings', 'lanka-qr'],
    queryFn: async () => {
      const res = await fetch('/api/settings/payments');
      if (!res.ok) return DEFAULT_LANKA_QR_SETTINGS;
      const json = (await res.json()) as { success: boolean; data?: LankaQrSettings };
      return json.data ?? DEFAULT_LANKA_QR_SETTINGS;
    },
    enabled: open,
    staleTime: 60_000,
  });
  const lankaQrEnabled = lankaQr.enabled;

  const {
    data: locationsData,
    isLoading: locationsLoading,
    isError: locationsError,
    isFetching: locationsFetching,
    refetch: refetchLocations,
  } = useLocations({ enabled: open });

  const districts = locationsData?.districts ?? [];
  const cities = locationsData?.cities ?? [];
  const usingFallbackCities = locationsData?.source === 'FALLBACK';

  useEffect(() => {
    if (open) void refetchLocations();
  }, [open, refetchLocations]);

  const { data: paymentAccounts = [] } = useQuery<PaymentAccountOption[]>({
    queryKey: ['payment-account-destinations'],
    queryFn: async () => {
      const res = await fetch('/api/store/payment-accounts/destinations');
      if (!res.ok) return [];
      const json = (await res.json()) as {
        success: boolean;
        data?: { accounts?: PaymentAccountOption[] };
      };
      return json.data?.accounts ?? [];
    },
    enabled: open,
    staleTime: 60_000,
  });

  const accountsOfType = useCallback(
    (type: PaymentAccountOption['type']) =>
      paymentAccounts.filter((account) => account.status === 'ACTIVE' && account.type === type),
    [paymentAccounts],
  );

  /** The account a method will settle into: explicit choice, else its default. */
  const accountFor = (type: PaymentAccountOption['type'], selectedId: string) => {
    const options = accountsOfType(type);
    if (selectedId && options.some((account) => account.id === selectedId)) {
      return { options, id: selectedId };
    }
    const fallback = options.find((account) => account.isDefault) ?? options[0];
    return { options, id: fallback?.id ?? '' };
  };

  const primaryAccountType =
    paymentMethod === 'SPLIT' ? 'CASH' : PAYMENT_ACCOUNT_TYPE[paymentMethod];
  const primaryAccount = accountFor(primaryAccountType, paymentAccountId);
  const splitAccount = accountFor('CREDIT_CARD', splitAccountId);
  const accountsReady =
    primaryAccount.id !== '' && (paymentMethod !== 'SPLIT' || splitAccount.id !== '');

  useEffect(() => {
    const t = setTimeout(() => setDebouncedSearch(search), 350);
    return () => clearTimeout(t);
  }, [search]);

  // Close dropdown on outside click
  useEffect(() => {
    function handleClick(e: MouseEvent) {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
        setShowDropdown(false);
      }
    }
    document.addEventListener('mousedown', handleClick);
    return () => document.removeEventListener('mousedown', handleClick);
  }, []);

  const { data: products, isFetching: searchLoading } = useQuery({
    queryKey: ['productSearch', debouncedSearch],
    queryFn: async () => {
      const params = new URLSearchParams({
        search: debouncedSearch,
        isArchived: 'false',
        limit: '12',
      });
      const res = await fetch(`/api/store/products?${params.toString()}`);
      const json = (await res.json()) as { success: boolean; data?: Product[] };
      return json.data ?? [];
    },
    enabled: debouncedSearch.length >= 2,
    staleTime: 10_000,
  });

  // Tenant VAT/SSCL rates: the sheet must price the sale the same way the API
  // will (subtotal − discount, apportioned across lines, then per-line tax).
  const { data: taxRates } = useQuery<{ vatRate: number; ssclRate: number }>({
    queryKey: ['tax-rates'],
    queryFn: async () => {
      const res = await fetch('/api/settings/taxes');
      if (!res.ok) return { vatRate: 0, ssclRate: 0 };
      const json = (await res.json()) as {
        success: boolean;
        data?: { vatRate: number; ssclRate: number };
      };
      return json.data ?? { vatRate: 0, ssclRate: 0 };
    },
    enabled: open,
    staleTime: 5 * 60 * 1000,
  });
  const rates = useMemo(
    () => ({ vatRate: taxRates?.vatRate ?? 0, ssclRate: taxRates?.ssclRate ?? 0 }),
    [taxRates],
  );

  // Price the cart exactly like createSale: line discounts, then the cart
  // discount apportioned across lines, then per-line VAT/SSCL/exempt tax.
  const totals = useMemo(
    () =>
      computeManagementSaleTotals(
        cart.map((item) => ({
          unitPrice: item.unitPrice,
          quantity: item.quantity,
          discountPercent: item.discountPercent,
          taxRule: item.taxRule,
        })),
        {
          cartDiscount: parseFloat(cartDiscount) || 0,
          deliveryCharge: deliverToCustomer ? parseFloat(deliveryCharge) || 0 : 0,
          taxRates: rates,
        },
      ),
    [cart, cartDiscount, deliverToCustomer, deliveryCharge, rates],
  );

  const cartSubtotal = totals.subtotal;
  const discountAmt = totals.discountAmount;
  const deliveryAmt = totals.deliveryCharge;
  const taxAmountNum = totals.taxAmount;
  const total = totals.total;
  const taxLabel =
    totals.taxRatesApplied.length === 1 ? `Tax (${totals.taxRatesApplied[0]}%)` : 'Tax';

  const addVariant = useCallback((product: Product, variant: ProductVariant) => {
    const desc = [variant.form, variant.packSize].filter(Boolean).join(' / ') || 'Default';
    setCart((prev) => {
      const existing = prev.find((i) => i.variantId === variant.id);
      if (existing) {
        return prev.map((i) =>
          i.variantId === variant.id ? { ...i, quantity: i.quantity + 1 } : i,
        );
      }
      return [
        ...prev,
        {
          variantId: variant.id,
          productName: product.name,
          variantDesc: desc,
          sku: variant.sku,
          unitPrice: parseFloat(variant.retailPrice),
          quantity: 1,
          discountPercent: 0,
          taxRule: product.taxRule ?? 'STANDARD_VAT',
          imageUrl: resolveProductThumbnail(
            product.mainImageThumbnailUrl,
            product.mainImageUrl,
            variant.thumbnailImageUrls,
            variant.imageUrls,
          ),
        },
      ];
    });
    setSearch('');
    setShowDropdown(false);
  }, []);

  const { mutate: submitSale, isPending } = useMutation({
    mutationFn: async () => {
      const body: Record<string, unknown> = {
        lines: cart.map((i) => ({
          variantId: i.variantId,
          quantity: i.quantity,
          discountPercent: i.discountPercent,
        })),
        cartDiscountAmount: discountAmt,
        paymentMethod,
        deliveryCharge: deliveryAmt,
      };
      // Guest / walk-in sales send no customerId and flag themselves explicitly
      // so the POS-requires-a-customer guard is relaxed on purpose.
      if (customer) {
        body.customerId = customer.id;
      } else {
        body.isGuestSale = true;
      }
      // The date input is `yyyy-mm-dd`; pin it to local noon so a backdated
      // entry can never drift into the previous day via a UTC shift.
      if (saleDate) {
        const parsedDate = new Date(`${saleDate}T12:00:00`);
        if (!Number.isNaN(parsedDate.getTime())) {
          body.saleDate = parsedDate.toISOString();
        }
      }
      if (paymentMethod === 'CASH') {
        body.cashReceived = parseFloat(cashReceived);
      }
      if (paymentMethod === 'CARD' && cardRef.trim()) {
        body.cardReferenceNumber = cardRef.trim();
      }
      if (paymentMethod === 'LANKAQR' && cardRef.trim()) {
        body.cardReferenceNumber = cardRef.trim();
      }
      if (paymentMethod === 'SPLIT') {
        body.cashReceived = parseFloat(cashReceived);
        body.cardAmount = parseFloat(cardAmount);
        if (cardRef.trim()) body.cardReferenceNumber = cardRef.trim();
        if (primaryAccount.id) body.paymentAccountId = primaryAccount.id;
        if (splitAccount.id) body.splitAccountId = splitAccount.id;
      } else if (primaryAccount.id) {
        body.paymentAccountId = primaryAccount.id;
      }

      if (deliverToCustomer) {
        body.deliverToCustomer = true;
        body.deliveryAddress = {
          fullName: deliveryAddress.fullName.trim(),
          phone: deliveryAddress.phone.trim(),
          addressLine1: deliveryAddress.addressLine1.trim(),
          ...(deliveryAddress.addressLine2.trim()
            ? { addressLine2: deliveryAddress.addressLine2.trim() }
            : {}),
          cityName: deliveryAddress.cityName.trim(),
          ...(deliveryAddress.cityId !== undefined ? { cityId: deliveryAddress.cityId } : {}),
          ...(deliveryAddress.districtName.trim()
            ? { districtName: deliveryAddress.districtName.trim() }
            : {}),
          ...(deliveryAddress.districtId !== undefined
            ? { districtId: deliveryAddress.districtId }
            : {}),
          ...(deliveryAddress.postalCode.trim()
            ? { postalCode: deliveryAddress.postalCode.trim() }
            : {}),
        };
        const weight = parseFloat(deliveryWeightKg);
        if (Number.isFinite(weight) && weight > 0) body.deliveryWeightKg = weight;
      }

      const res = await fetch('/api/store/sales', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const json = (await res.json()) as { success: boolean; error?: { message: string } };
      if (!json.success) throw new Error(json.error?.message ?? 'Failed to create sale');
      return json;
    },
    onSuccess: () => {
      toast.success('Sale recorded successfully');
      // `saleQueryKey()` is the same prefix SaleHistoryTable reads, so the list
      // refetches in place — no manual reload, no stale row.
      void qc.invalidateQueries({ queryKey: saleQueryKey() });
      onSuccess?.();
      resetForm();
      onOpenChange(false);
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : 'Failed to create sale');
    },
  });

  function resetForm() {
    setSearch('');
    setCart([]);
    setCartDiscount('');
    setPaymentMethod('CASH');
    setCashReceived('');
    setCardRef('');
    setCardAmount('');
    setCustomer(null);
    setSaleDate(toYMD(new Date()));
    setDeliveryCharge('');
    setPaymentAccountId('');
    setSplitAccountId('');
    setDeliverToCustomer(false);
    setDeliveryAddress(EMPTY_DELIVERY_ADDRESS);
    setDeliveryWeightKg('');
  }

  const cashNum = parseFloat(cashReceived) || 0;
  const cardNum = parseFloat(cardAmount) || 0;

  const isPaymentValid =
    cart.length > 0 &&
    (paymentMethod === 'CASH'
      ? cashNum >= total
      : paymentMethod === 'CARD' || paymentMethod === 'BANK_TRANSFER'
        ? true
        : paymentMethod === 'LANKAQR'
          ? !lankaQr.referenceRequired || cardRef.trim().length > 0
          : cashNum > 0 && cardNum > 0 && cashNum + cardNum >= total);

  const deliveryAddressValid =
    !deliverToCustomer ||
    (deliveryAddress.fullName.trim().length > 0 &&
      deliveryAddress.phone.trim().length > 0 &&
      deliveryAddress.addressLine1.trim().length > 0 &&
      deliveryAddress.cityName.trim().length > 0);

  const paymentMethods: PaymentMethod[] = lankaQrEnabled
    ? ['CASH', 'CARD', 'BANK_TRANSFER', 'LANKAQR', 'SPLIT']
    : ['CASH', 'CARD', 'BANK_TRANSFER', 'SPLIT'];

  const cityOptions = cities.map((city) => ({
    value: city.id !== null ? `id:${city.id}` : `name:${city.name}`,
    label: city.name,
  }));
  const selectedCityValue =
    deliveryAddress.cityId !== undefined
      ? `id:${deliveryAddress.cityId}`
      : deliveryAddress.cityName
        ? `name:${deliveryAddress.cityName}`
        : '';

  function handleCityChange(value: string) {
    const city = cities.find(
      (option) =>
        (option.id !== null ? `id:${option.id}` : `name:${option.name}`) === value,
    );
    if (!city) {
      setDeliveryAddress((prev) => ({
        ...prev,
        cityName: '',
        cityId: undefined,
        districtName: '',
        districtId: undefined,
      }));
      return;
    }
    // Trans Express returns cities per district; use that mapping to fill the
    // district automatically. Older caches without the mapping clear it so a
    // previous city's district never stays attached to the new city.
    const mappedDistrict =
      city.districtId != null
        ? districts.find((district) => district.id === city.districtId)
        : undefined;
    setDeliveryAddress((prev) => ({
      ...prev,
      cityName: city.name,
      cityId: city.id ?? undefined,
      districtName: mappedDistrict?.text ?? city.districtName ?? '',
      districtId: mappedDistrict?.id ?? city.districtId ?? undefined,
    }));
  }

  const canSubmit = isPaymentValid && deliveryAddressValid && accountsReady && !isPending;

  return (
    <Sheet
      open={open}
      onOpenChange={(v) => {
        if (!isPending) {
          if (!v) resetForm();
          onOpenChange(v);
        }
      }}
    >
      <SheetContent
        className="flex w-full flex-col overflow-hidden sm:max-w-lg"
        // The Record Sale form holds a half-entered cart. A stray tap on the
        // backdrop (common on touch screens) must never discard it, so the
        // sheet only closes through its explicit X / Cancel actions.
        onInteractOutside={(event) => event.preventDefault()}
        onEscapeKeyDown={(event) => event.preventDefault()}
      >
        <SheetHeader className="shrink-0">
          <SheetTitle className="font-display text-espresso">Record Sale</SheetTitle>
        </SheetHeader>

        <div className="flex flex-1 flex-col gap-4 overflow-y-auto px-4 py-4">
          {/* Customer (or guest / walk-in) + selling date */}
          <div className="grid gap-3 sm:grid-cols-2">
            <CustomerPicker
              value={customer}
              onChange={setCustomer}
              disabled={isPending}
              className="sm:col-span-2"
            />
            <div className="sm:col-span-2">
              <Label
                htmlFor="sale-date"
                className="text-espresso mb-1.5 block text-xs font-semibold"
              >
                Selling Date
              </Label>
              <Input
                id="sale-date"
                type="date"
                value={saleDate}
                max={toYMD(new Date())}
                onChange={(e) => setSaleDate(e.target.value)}
                disabled={isPending}
              />
            </div>
          </div>

          {/* Deliver to customer: sale + delivery created together */}
          <div className="border-mist rounded-lg border p-3">
            <label
              htmlFor="deliver-to-customer"
              className="flex cursor-pointer items-start gap-2.5"
            >
              <Checkbox
                id="deliver-to-customer"
                checked={deliverToCustomer}
                onCheckedChange={(checked) => {
                  const next = checked === true;
                  setDeliverToCustomer(next);
                  if (next) {
                    setDeliveryAddress((prev) => ({
                      ...prev,
                      fullName: prev.fullName || customer?.name || '',
                      phone: prev.phone || customer?.phone || '',
                    }));
                  } else {
                    setDeliveryCharge('');
                  }
                }}
                disabled={isPending}
                className="mt-0.5"
              />
              <span>
                <span className="text-espresso block text-sm font-semibold">
                  Deliver to customer
                </span>
                <span className="text-sand-ink block text-xs">
                  Creates a paid delivery in Dispatch Orders. The courier collects nothing; the
                  sale&apos;s Delivery Charge is used as the shipping fee.
                </span>
              </span>
            </label>

            {deliverToCustomer && (
              <div className="mt-3 grid gap-3 sm:grid-cols-2">
                <div className="sm:col-span-2">
                  <Label
                    htmlFor="delivery-charge"
                    className="text-espresso mb-1.5 block text-xs font-semibold"
                  >
                    Delivery Charge (LKR)
                  </Label>
                  <Input
                    id="delivery-charge"
                    type="number"
                    min="0"
                    step="1"
                    value={deliveryCharge}
                    onChange={(e) => setDeliveryCharge(e.target.value)}
                    placeholder="0"
                    disabled={isPending}
                  />
                </div>
                <div>
                  <Label htmlFor="delivery-full-name" className="mb-1.5 block text-xs font-semibold">
                    Recipient name *
                  </Label>
                  <Input
                    id="delivery-full-name"
                    value={deliveryAddress.fullName}
                    onChange={(e) =>
                      setDeliveryAddress((prev) => ({ ...prev, fullName: e.target.value }))
                    }
                    disabled={isPending}
                  />
                </div>
                <div>
                  <Label htmlFor="delivery-phone" className="mb-1.5 block text-xs font-semibold">
                    Phone *
                  </Label>
                  <Input
                    id="delivery-phone"
                    value={deliveryAddress.phone}
                    onChange={(e) =>
                      setDeliveryAddress((prev) => ({ ...prev, phone: e.target.value }))
                    }
                    placeholder="07XXXXXXXX"
                    disabled={isPending}
                  />
                </div>
                <div className="sm:col-span-2">
                  <Label htmlFor="delivery-address-1" className="mb-1.5 block text-xs font-semibold">
                    Address *
                  </Label>
                  <Input
                    id="delivery-address-1"
                    value={deliveryAddress.addressLine1}
                    onChange={(e) =>
                      setDeliveryAddress((prev) => ({ ...prev, addressLine1: e.target.value }))
                    }
                    disabled={isPending}
                  />
                </div>
                <div className="sm:col-span-2">
                  <Label htmlFor="delivery-address-2" className="mb-1.5 block text-xs font-semibold">
                    Address line 2
                  </Label>
                  <Input
                    id="delivery-address-2"
                    value={deliveryAddress.addressLine2}
                    onChange={(e) =>
                      setDeliveryAddress((prev) => ({ ...prev, addressLine2: e.target.value }))
                    }
                    disabled={isPending}
                  />
                </div>
                {locationsError && (
                  <div className="text-terracotta flex items-center justify-between gap-2 text-xs sm:col-span-2">
                    <span>Could not load courier locations.</span>
                    <button
                      type="button"
                      onClick={() => void refetchLocations()}
                      disabled={locationsFetching}
                      className="underline disabled:opacity-50"
                    >
                      {locationsFetching ? 'Retrying…' : 'Retry'}
                    </button>
                  </div>
                )}
                <div>
                  <Label htmlFor="delivery-city" className="mb-1.5 block text-xs font-semibold">
                    City *
                  </Label>
                  <SearchableSelect
                    id="delivery-city"
                    value={selectedCityValue}
                    onChange={handleCityChange}
                    options={cityOptions}
                    placeholder={
                      locationsLoading
                        ? 'Loading cities…'
                        : cityOptions.length === 0
                          ? 'Cities unavailable'
                          : 'Search and select city'
                    }
                    searchPlaceholder=""
                    emptyMessage="No matching city"
                    minSearchChars={3}
                    maxResults={50}
                    disabled={isPending || locationsLoading || cityOptions.length === 0}
                    clearable
                  />
                  {usingFallbackCities && (
                    <p className="text-mist-ink mt-1 text-[11px]">
                      Common cities shown. Sync Trans Express locations in Delivery Settings for the
                      full courier city list.
                    </p>
                  )}
                </div>
                <div>
                  <Label
                    htmlFor="delivery-district"
                    className="mb-1.5 block text-xs font-semibold"
                  >
                    District
                  </Label>
                  <Input
                    id="delivery-district"
                    value={deliveryAddress.districtName}
                    readOnly
                    aria-readonly="true"
                    placeholder={
                      locationsLoading
                        ? 'Loading…'
                        : deliveryAddress.cityName
                          ? 'No district mapping for this city'
                          : 'Select a city first'
                    }
                    disabled={isPending}
                    className="text-espresso/80 bg-linen/40 cursor-default focus-visible:border-input focus-visible:ring-0"
                  />
                  <p className="text-mist-ink mt-1 text-[11px]">
                    Filled automatically from the selected city.
                  </p>
                </div>
                <div>
                  <Label htmlFor="delivery-postal" className="mb-1.5 block text-xs font-semibold">
                    Postal code
                  </Label>
                  <Input
                    id="delivery-postal"
                    value={deliveryAddress.postalCode}
                    onChange={(e) =>
                      setDeliveryAddress((prev) => ({ ...prev, postalCode: e.target.value }))
                    }
                    disabled={isPending}
                  />
                </div>
                <div>
                  <Label htmlFor="delivery-weight" className="mb-1.5 block text-xs font-semibold">
                    Weight (kg)
                  </Label>
                  <Input
                    id="delivery-weight"
                    type="number"
                    min="0"
                    step="0.01"
                    value={deliveryWeightKg}
                    onChange={(e) => setDeliveryWeightKg(e.target.value)}
                    placeholder="Optional"
                    disabled={isPending}
                  />
                </div>
                {!deliveryAddressValid && (
                  <p className="text-terracotta sm:col-span-2 text-xs">
                    Recipient name, phone, address and city are required when delivering.
                  </p>
                )}
              </div>
            )}
          </div>

          {/* Product search */}
          <div className="relative" ref={dropdownRef}>
            <Label
              htmlFor="product-search"
              className="text-espresso mb-1.5 block text-xs font-semibold"
            >
              Add Products
            </Label>
            <div className="relative">
              <Search className="text-sand-ink pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2" />
              <Input
                id="product-search"
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  setShowDropdown(true);
                }}
                onFocus={() => setShowDropdown(true)}
                placeholder="Search by name or SKU…"
                className="pl-9"
                autoComplete="off"
              />
              {searchLoading && (
                <Loader2 className="text-sand-ink absolute top-1/2 right-3 h-4 w-4 -translate-y-1/2 animate-spin" />
              )}
            </div>

            {showDropdown && debouncedSearch.length >= 2 && products && products.length > 0 && (
              <div className="border-mist absolute top-full left-0 z-20 mt-1 max-h-56 w-full overflow-y-auto rounded-lg border bg-white shadow-lg">
                {products.flatMap((product) =>
                  product.variants.map((variant) => (
                    <button
                      key={variant.id}
                      type="button"
                      onClick={() => addVariant(product, variant)}
                      className="hover:bg-linen flex w-full items-center gap-2.5 px-3 py-2 text-left text-sm transition-colors"
                    >
                      <ProductThumbnail
                        src={resolveProductThumbnail(
                          product.mainImageThumbnailUrl,
                          product.mainImageUrl,
                          variant.thumbnailImageUrls,
                          variant.imageUrls,
                        )}
                        alt={product.name}
                        size={36}
                      />
                      <div className="min-w-0 flex-1">
                        <span className="text-espresso font-medium">{product.name}</span>
                        {(variant.form ?? variant.packSize) && (
                          <span className="text-sand-ink ml-1.5 text-xs">
                            {[variant.form, variant.packSize].filter(Boolean).join(' / ')}
                          </span>
                        )}
                        <span className="text-sand-ink/60 ml-1.5 text-xs">{variant.sku}</span>
                      </div>
                      <span className="text-espresso ml-3 shrink-0 text-sm font-semibold">
                        {formatRupee(parseFloat(variant.retailPrice))}
                      </span>
                    </button>
                  )),
                )}
              </div>
            )}
          </div>

          {/* Cart */}
          {cart.length > 0 && (
            <div className="border-mist divide-mist/40 divide-y rounded-lg border">
              {cart.map((item) => (
                <div key={item.variantId} className="flex items-center gap-2 px-3 py-2">
                  <ProductThumbnail src={item.imageUrl} alt={item.productName} size={32} />
                  <div className="min-w-0 flex-1">
                    <p className="text-espresso truncate text-sm font-medium">{item.productName}</p>
                    <p className="text-sand-ink text-xs">
                      {item.variantDesc} · {item.sku}
                    </p>
                  </div>

                  {/* Qty controls */}
                  <div className="flex shrink-0 items-center gap-1">
                    <button
                      type="button"
                      onClick={() =>
                        setCart((prev) =>
                          prev
                            .map((i) =>
                              i.variantId === item.variantId
                                ? { ...i, quantity: i.quantity - 1 }
                                : i,
                            )
                            .filter((i) => i.quantity > 0),
                        )
                      }
                      className="border-mist text-sand-ink hover:border-terracotta hover:text-terracotta flex h-6 w-6 items-center justify-center rounded border transition-colors"
                    >
                      <Minus className="h-3 w-3" />
                    </button>
                    <span className="text-espresso w-6 text-center text-sm font-semibold">
                      {item.quantity}
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        setCart((prev) =>
                          prev.map((i) =>
                            i.variantId === item.variantId ? { ...i, quantity: i.quantity + 1 } : i,
                          ),
                        )
                      }
                      className="border-mist text-sand-ink hover:border-terracotta hover:text-terracotta flex h-6 w-6 items-center justify-center rounded border transition-colors"
                    >
                      <Plus className="h-3 w-3" />
                    </button>
                  </div>

                  <span className="text-espresso w-20 shrink-0 text-right text-sm font-semibold">
                    {formatRupee(item.unitPrice * item.quantity * (1 - item.discountPercent / 100))}
                  </span>

                  <button
                    type="button"
                    onClick={() =>
                      setCart((prev) => prev.filter((i) => i.variantId !== item.variantId))
                    }
                    className="text-sand-ink hover:text-terracotta shrink-0 transition-colors"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              ))}
            </div>
          )}

          {cart.length > 0 && (
            <>
              {/* Cart discount */}
              <div className="flex items-center gap-3">
                <Label
                  htmlFor="cart-discount"
                  className="text-espresso shrink-0 text-xs font-semibold"
                >
                  Cart Discount (LKR)
                </Label>
                <Input
                  id="cart-discount"
                  type="number"
                  min="0"
                  step="1"
                  value={cartDiscount}
                  onChange={(e) => setCartDiscount(e.target.value)}
                  className="h-8 text-right"
                  placeholder="0"
                />
              </div>

              {/* Totals */}
              <dl className="divide-mist/40 border-mist divide-y rounded-lg border text-sm">
                <div className="flex justify-between px-3 py-1.5">
                  <dt className="text-sand-ink">Subtotal</dt>
                  <dd className="text-espresso font-medium">{formatRupee(cartSubtotal)}</dd>
                </div>
                {deliveryAmt > 0 && (
                  <div className="flex justify-between px-3 py-1.5">
                    <dt className="text-sand-ink">Delivery</dt>
                    <dd className="text-espresso font-medium">{formatRupee(deliveryAmt)}</dd>
                  </div>
                )}
                {discountAmt > 0 && (
                  <div className="text-terracotta flex justify-between px-3 py-1.5">
                    <dt>Discount</dt>
                    <dd>−{formatRupee(discountAmt)}</dd>
                  </div>
                )}
                <div className="flex justify-between px-3 py-1.5">
                  <dt className="text-sand-ink">{taxLabel}</dt>
                  <dd className="text-espresso font-medium">{formatRupee(taxAmountNum)}</dd>
                </div>
                <div className="flex justify-between px-3 py-2">
                  <dt className="text-espresso font-semibold">Total</dt>
                  <dd className="text-espresso text-base font-bold">{formatRupee(total)}</dd>
                </div>
              </dl>

              {/* Payment method */}
              <div>
                <Label className="text-espresso mb-2 block text-xs font-semibold">
                  Payment Method
                </Label>
                <div className={`grid gap-2 ${lankaQrEnabled ? 'grid-cols-1 sm:grid-cols-5' : 'grid-cols-1 sm:grid-cols-4'}`}>
                  {paymentMethods.map((m) => (
                    <button
                      key={m}
                      type="button"
                      onClick={() => setPaymentMethod(m)}
                      className={`rounded-md border py-2 text-sm font-medium transition-colors ${
                        paymentMethod === m
                          ? 'border-terracotta bg-terracotta/10 text-terracotta'
                          : 'border-mist text-sand-ink hover:border-terracotta/50 hover:text-espresso'
                      }`}
                    >
                      {PAYMENT_METHOD_LABEL[m]}
                    </button>
                  ))}
                </div>
              </div>

              {/* Payment account: every sale must post to a real account */}
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <Label className="text-espresso mb-1.5 block text-xs font-semibold">
                    {paymentMethod === 'SPLIT' ? 'Cash account' : 'Payment account'}
                  </Label>
                  <Select
                    value={primaryAccount.id}
                    onValueChange={setPaymentAccountId}
                    disabled={isPending || primaryAccount.options.length === 0}
                  >
                    <SelectTrigger className="w-full">
                      <SelectValue placeholder="Select account" />
                    </SelectTrigger>
                    <SelectContent>
                      {primaryAccount.options.map((account) => (
                        <SelectItem key={account.id} value={account.id}>
                          {account.name}
                          {account.isDefault ? ' (default)' : ''}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  {primaryAccount.options.length === 0 && (
                    <p className="text-terracotta mt-1 text-xs">
                      No active {primaryAccountType} account. Add one under Payment Accounts
                      before saving.
                    </p>
                  )}
                </div>

                {paymentMethod === 'SPLIT' && (
                  <div>
                    <Label className="text-espresso mb-1.5 block text-xs font-semibold">
                      Card account
                    </Label>
                    <Select
                      value={splitAccount.id}
                      onValueChange={setSplitAccountId}
                      disabled={isPending || splitAccount.options.length === 0}
                    >
                      <SelectTrigger className="w-full">
                        <SelectValue placeholder="Select account" />
                      </SelectTrigger>
                      <SelectContent>
                        {splitAccount.options.map((account) => (
                          <SelectItem key={account.id} value={account.id}>
                            {account.name}
                            {account.isDefault ? ' (default)' : ''}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    {splitAccount.options.length === 0 && (
                      <p className="text-terracotta mt-1 text-xs">
                        No active CREDIT_CARD account for the card portion.
                      </p>
                    )}
                  </div>
                )}
              </div>

              {/* Cash received */}
              {(paymentMethod === 'CASH' || paymentMethod === 'SPLIT') && (
                <div>
                  <Label
                    htmlFor="cash-received"
                    className="text-espresso mb-1.5 block text-xs font-semibold"
                  >
                    Cash Received (LKR)
                  </Label>
                  <Input
                    id="cash-received"
                    type="number"
                    min="0"
                    step="1"
                    value={cashReceived}
                    onChange={(e) => setCashReceived(e.target.value)}
                    placeholder={`e.g. ${Math.ceil(total)}`}
                  />
                  {paymentMethod === 'CASH' && cashNum >= total && cashNum > 0 && (
                    <p className="text-sand-ink mt-1 text-xs">
                      Change:{' '}
                      <span className="text-espresso font-medium">
                        {formatRupee(cashNum - total)}
                      </span>
                    </p>
                  )}
                </div>
              )}

              {/* Card amount (SPLIT) */}
              {paymentMethod === 'SPLIT' && (
                <div>
                  <Label
                    htmlFor="card-amount"
                    className="text-espresso mb-1.5 block text-xs font-semibold"
                  >
                    Card Amount (LKR)
                  </Label>
                  <Input
                    id="card-amount"
                    type="number"
                    min="0"
                    step="1"
                    value={cardAmount}
                    onChange={(e) => setCardAmount(e.target.value)}
                  />
                </div>
              )}

              {/* Card / QR reference */}
              {(paymentMethod === 'CARD' ||
                paymentMethod === 'LANKAQR' ||
                paymentMethod === 'SPLIT') && (
                <div>
                  <Label
                    htmlFor="card-ref"
                    className="text-espresso mb-1.5 block text-xs font-semibold"
                  >
                    {paymentMethod === 'LANKAQR' ? 'QR Reference' : 'Card Reference'}
                    {paymentMethod === 'SPLIT' ||
                    (paymentMethod === 'LANKAQR' && !lankaQr.referenceRequired)
                      ? ' (optional)'
                      : paymentMethod === 'CARD'
                        ? ' (optional)'
                        : ''}
                  </Label>
                  <Input
                    id="card-ref"
                    value={cardRef}
                    onChange={(e) => setCardRef(e.target.value)}
                    placeholder={
                      paymentMethod === 'LANKAQR'
                        ? 'Bank QR transaction reference'
                        : 'Approval / reference number'
                    }
                    maxLength={20}
                  />
                </div>
              )}
            </>
          )}
        </div>

        <SheetFooter className="shrink-0 gap-2 pt-2">
          <Button
            variant="outline"
            onClick={() => {
              resetForm();
              onOpenChange(false);
            }}
            disabled={isPending}
          >
            Cancel
          </Button>
          <Button
            onClick={() => submitSale()}
            disabled={!canSubmit}
            className="bg-espresso text-pearl hover:bg-espresso/90"
          >
            {isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            Record Sale
          </Button>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}
