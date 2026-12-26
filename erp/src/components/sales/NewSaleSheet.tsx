'use client';

import { useState, useCallback, useEffect, useRef, useMemo } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Loader2, Minus, Plus, Search, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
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
import {
  isValidSriLankaPhone,
  normalizeSriLankaPhone,
  SRI_LANKA_PHONE_ERROR,
} from '@/lib/validators/shared';
import { CustomerPicker, type PickedCustomer } from '@/components/sales/CustomerPicker';
import { ProductThumbnail, resolveProductThumbnail } from '@/components/sales/ProductThumbnail';
import { saleQueryKey } from '@/components/sales/saleQueryKey';
import { computeManagementSaleTotals } from '@/lib/pricing/managementSaleTotals';
import type { TaxRuleValue } from '@/lib/constants/product-options';
import {
  DEFAULT_LANKA_QR_SETTINGS,
  type LankaQrSettings,
} from '@/lib/payments/lanka-qr-config';
import { formatQuantity, formatQuantityWithUnit, roundQuantity } from '@/lib/units/quantity.core';

function RecordSaleQuantityInput({
  value,
  max,
  unitLabel,
  onChange,
}: {
  value: number;
  max: number;
  unitLabel: string;
  onChange: (next: number) => void;
}) {
  const [text, setText] = useState(formatQuantity(value));
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (document.activeElement !== inputRef.current) {
      setText(formatQuantity(value));
    }
  }, [value]);
  return (
    <input
      ref={inputRef}
      type="number"
      inputMode="decimal"
      min="0.0001"
      max={Number.isFinite(max) ? max : undefined}
      step="any"
      value={text}
      aria-label={`Quantity in ${unitLabel}`}
      onChange={(event) => {
        const raw = event.target.value;
        setText(raw);
        if (raw === '') return;
        const parsed = Number(raw);
        if (!Number.isFinite(parsed) || parsed <= 0) return;
        onChange(parsed);
      }}
      onBlur={() => setText(formatQuantity(value))}
      className="border-mist text-espresso focus:border-terracotta w-16 rounded border px-1 py-0.5 text-center text-sm font-semibold focus:outline-none"
    />
  );
}

// ── Types ─────────────────────────────────────────────────────────────────────

interface ProductVariant {
  id: string;
  sku: string;
  form: string | null;
  packSize: string | null;
  unit?: string;
  unitName?: string;
  unitShortLabel?: string;
  unitAllowDecimal?: boolean;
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
  /** Stock snapshot from the product search result; caps the cart quantity. */
  stockQuantity: number;
  unitShortLabel?: string | undefined;
  unitAllowDecimal?: boolean | undefined;
  discountPercent: number;
  taxRule: TaxRuleValue;
  imageUrl: string | null;
}

type PaymentBehavior =
  | 'CASH'
  | 'CARD'
  | 'BANK_TRANSFER'
  | 'LANKAQR'
  | 'DIGITAL_GATEWAY'
  | 'COD';
type SplitLegMethod = 'CASH' | 'CARD' | 'BANK_TRANSFER' | 'LANKAQR' | 'COD';

interface PaymentMethodAccountOption {
  id: string;
  name: string;
  type: 'CASH' | 'BANK' | 'PAYMENT_GATEWAY' | 'COURIER' | 'WALLET' | 'CREDIT_CARD';
  accountNumber: string | null;
  isDefault: boolean;
}

interface PaymentMethodOption {
  id: string;
  code: string;
  name: string;
  behavior: PaymentBehavior;
  isSystem: boolean;
  requiresReference: boolean;
  allowSplit: boolean;
  sortOrder: number;
  legacyMethod: SplitLegMethod;
  accounts: PaymentMethodAccountOption[];
}

interface ExchangeCreditOption {
  id: string;
  ref: string;
  refundAmount: string;
  originalSaleId: string;
  originalSaleRef: string;
  customerId?: string | null;
  customerName?: string | null;
  createdAt: string;
}

interface SaleQuoteResponse {
  subtotal: number;
  manualDiscount: number;
  promotionDiscount: number;
  discountAmount: number;
  appliedPromotions: Array<{
    promotionId: string;
    label: string;
    discountAmount: string;
    promotionType: string;
  }>;
  taxAmount: number;
  taxRatesApplied: number[];
  deliveryCharge: number;
  total: number;
}

interface DeliveryAddressForm {
  fullName: string;
  phone: string;
  phone2: string;
  addressLine1: string;
  addressLine2: string;
  cityName: string;
  districtName: string;
  /** Courier master ids captured from the synced location dropdowns. */
  cityId?: number | undefined;
  districtId?: number | undefined;
}

const EMPTY_DELIVERY_ADDRESS: DeliveryAddressForm = {
  fullName: '',
  phone: '',
  phone2: '',
  addressLine1: '',
  addressLine2: '',
  cityName: '',
  districtName: '',
};

const SPLIT_MODE = 'SPLIT';

interface NewSaleSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSuccess?: () => void;
  /** When set, the same Record Sale form edits this completed sale. */
  editingSaleId?: string | null | undefined;
}

interface EditSaleDetail {
  id: string;
  status: string;
  customerId: string | null;
  customer?: { id: string; name: string; phone: string; phone2?: string | null; address?: string | null; city?: string | null } | null;
  saleDate: string | null;
  createdAt: string;
  subtotal: string | number;
  discountAmount: string | number;
  taxAmount: string | number;
  totalAmount: string | number;
  deliveryCharge: string | number;
  paymentMethod: string | null;
  linkedReturnId?: string | null;
  appliedPromotions?: unknown;
  lines: Array<{
    id: string;
    variantId: string | null;
    productNameSnapshot: string;
    variantDescriptionSnapshot: string;
    sku: string;
    unitPrice: string | number;
    quantity: number;
    discountPercent: string | number;
    variant?: {
      stockQuantity?: number;
      unitShortLabel?: string;
      unitAllowDecimal?: boolean;
      product?: { taxRule?: TaxRuleValue | null };
    } | null;
  }>;
  payments: Array<{
    method: string;
    amount: string | number;
    paymentMethodOptionId?: string | null;
    accountId?: string | null;
    cardReferenceNumber?: string | null;
    paymentMethodOption?: { id: string; name: string } | null;
  }>;
  deliveries?: Array<{
    id: string;
    status: string;
    address?: {
      fullName: string;
      phone: string;
      phone2?: string | null;
      addressLine1: string;
      addressLine2?: string | null;
      cityName: string;
      cityId?: number | null;
      districtName?: string | null;
      districtId?: number | null;
    } | null;
  }>;
}

// ── Component ─────────────────────────────────────────────────────────────────

export function NewSaleSheet({
  open,
  onOpenChange,
  onSuccess,
  editingSaleId = null,
}: NewSaleSheetProps) {
  const qc = useQueryClient();
  const isEditMode = Boolean(editingSaleId);
  const editPrefillKeyRef = useRef<string | null>(null);
  const [editBlockedMessage, setEditBlockedMessage] = useState<string | null>(null);

  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [showDropdown, setShowDropdown] = useState(false);
  const [cart, setCart] = useState<CartItem[]>([]);
  const [cartDiscount, setCartDiscount] = useState('');
  const [paymentMethod, setPaymentMethod] = useState('');
  const [appliedExchangeCredit, setAppliedExchangeCredit] =
    useState<ExchangeCreditOption | null>(null);
  const [exchangeRefInput, setExchangeRefInput] = useState('');
  const [exchangeLookupError, setExchangeLookupError] = useState('');
  const [exchangeLookupPending, setExchangeLookupPending] = useState(false);
  const [cashReceived, setCashReceived] = useState('');
  const [cardRef, setCardRef] = useState('');
  const [cardAmount, setCardAmount] = useState('');
  const [customer, setCustomer] = useState<PickedCustomer | null>(null);
  const [saleDate, setSaleDate] = useState(() => toYMD(new Date()));
  const [deliveryCharge, setDeliveryCharge] = useState('');
  const [paymentAccountId, setPaymentAccountId] = useState('');
  const [splitMethod1, setSplitMethod1] = useState('');
  const [splitMethod2, setSplitMethod2] = useState('');
  const [splitFirstAccountId, setSplitFirstAccountId] = useState('');
  const [splitSecondAccountId, setSplitSecondAccountId] = useState('');
  const [deliverToCustomer, setDeliverToCustomer] = useState(false);
  const [deliveryAddress, setDeliveryAddress] = useState<DeliveryAddressForm>(
    EMPTY_DELIVERY_ADDRESS,
  );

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

  const { data: paymentMethods = [] } = useQuery<PaymentMethodOption[]>({
    queryKey: ['payment-methods', 'available'],
    queryFn: async () => {
      const res = await fetch('/api/store/payment-methods/available');
      if (!res.ok) return [];
      const json = (await res.json()) as {
        success: boolean;
        data?: { methods?: PaymentMethodOption[] };
      };
      return json.data?.methods ?? [];
    },
    enabled: open,
    staleTime: 0,
  });

  const { data: editSaleDetail } = useQuery<EditSaleDetail>({
    queryKey: ['sale-edit-detail', editingSaleId],
    queryFn: async () => {
      const res = await fetch(`/api/store/sales/${editingSaleId}`);
      const json = (await res.json()) as {
        success?: boolean;
        data?: EditSaleDetail;
        error?: { message?: string };
      };
      if (!res.ok || !json.success || !json.data) {
        throw new Error(json.error?.message ?? 'Failed to load sale');
      }
      return json.data;
    },
    enabled: open && Boolean(editingSaleId),
    staleTime: 0,
  });

  /* eslint-disable react-hooks/set-state-in-effect */
  useEffect(() => {
    if (!open || !editingSaleId || !editSaleDetail) return;
    if (editPrefillKeyRef.current === editingSaleId) return;
    const needsLegacyMethodLookup = editSaleDetail.payments.some(
      (payment) =>
        !payment.paymentMethodOptionId &&
        !payment.paymentMethodOption?.id &&
        payment.method !== 'STORE_CREDIT' &&
        payment.method !== 'EXCHANGE_CREDIT',
    );
    if (needsLegacyMethodLookup && paymentMethods.length === 0) return;

    editPrefillKeyRef.current = editingSaleId;
    setEditBlockedMessage(
      editSaleDetail.status !== 'COMPLETED'
        ? 'Only completed sales can be edited.'
        : editSaleDetail.linkedReturnId ||
            editSaleDetail.payments.some(
              (payment) =>
                payment.method === 'STORE_CREDIT' || payment.method === 'EXCHANGE_CREDIT',
            )
          ? 'Sales paid with store/exchange credit cannot be edited here - use a return or void instead.'
          : null,
    );

    const promos = Array.isArray(editSaleDetail.appliedPromotions)
      ? (editSaleDetail.appliedPromotions as Array<{ discountAmount?: string | number }>)
      : [];
    const promoTotal = promos.reduce(
      (sum, promotion) => sum + (Number(promotion?.discountAmount) || 0),
      0,
    );
    const manualDiscount = Math.max(
      (Number(editSaleDetail.discountAmount) || 0) - promoTotal,
      0,
    );

    setCart(
      editSaleDetail.lines
        .filter((line) => Boolean(line.variantId))
        .map((line) => ({
          variantId: line.variantId!,
          productName: line.productNameSnapshot,
          variantDesc: line.variantDescriptionSnapshot,
          sku: line.sku,
          unitPrice: Number(line.unitPrice) || 0,
          quantity: line.quantity,
          stockQuantity: (line.variant?.stockQuantity ?? 0) + line.quantity,
          unitShortLabel: line.variant?.unitShortLabel,
          unitAllowDecimal: line.variant?.unitAllowDecimal,
          discountPercent: Number(line.discountPercent) || 0,
          taxRule: line.variant?.product?.taxRule ?? 'STANDARD_VAT',
          imageUrl: null,
        })),
    );
    setCartDiscount(manualDiscount > 0 ? String(manualDiscount) : '');
    setCustomer(
      editSaleDetail.customer
        ? {
            id: editSaleDetail.customer.id,
            name: editSaleDetail.customer.name,
            phone: editSaleDetail.customer.phone,
            phone2: editSaleDetail.customer.phone2 ?? null,
            address: editSaleDetail.customer.address ?? null,
            city: editSaleDetail.customer.city ?? null,
          }
        : null,
    );
    const saleDateValue = new Date(editSaleDetail.saleDate ?? editSaleDetail.createdAt);
    setSaleDate(Number.isNaN(saleDateValue.getTime()) ? toYMD(new Date()) : toYMD(saleDateValue));
    const existingDeliveryCharge = Number(editSaleDetail.deliveryCharge) || 0;
    setDeliveryCharge(existingDeliveryCharge > 0 ? String(existingDeliveryCharge) : '');

    const delivery =
      editSaleDetail.deliveries?.find((candidate) => candidate.status !== 'CANCELED') ?? null;
    setDeliverToCustomer(Boolean(delivery));
    if (delivery?.address) {
      setDeliveryAddress({
        fullName: delivery.address.fullName,
        phone: normalizeSriLankaPhone(delivery.address.phone) ?? delivery.address.phone,
        phone2: delivery.address.phone2
          ? (normalizeSriLankaPhone(delivery.address.phone2) ?? delivery.address.phone2)
          : '',
        addressLine1: delivery.address.addressLine1,
        addressLine2: delivery.address.addressLine2 ?? '',
        cityName: delivery.address.cityName,
        districtName: delivery.address.districtName ?? '',
        cityId: delivery.address.cityId ?? undefined,
        districtId: delivery.address.districtId ?? undefined,
      });
    } else {
      setDeliveryAddress(EMPTY_DELIVERY_ADDRESS);
    }

    const payablePayments = editSaleDetail.payments.filter(
      (payment) => payment.method !== 'STORE_CREDIT' && payment.method !== 'EXCHANGE_CREDIT',
    );
    const methodIdFor = (payment: EditSaleDetail['payments'][number]) =>
      payment.paymentMethodOptionId ??
      payment.paymentMethodOption?.id ??
      paymentMethods.find((method) => method.legacyMethod === payment.method)?.id ??
      '';
    if (editSaleDetail.paymentMethod === 'SPLIT' && payablePayments.length >= 2) {
      const [first, second] = payablePayments;
      setPaymentMethod(SPLIT_MODE);
      setSplitMethod1(methodIdFor(first!));
      setSplitMethod2(methodIdFor(second!));
      setSplitFirstAccountId(first!.accountId ?? '');
      setSplitSecondAccountId(second!.accountId ?? '');
      setCashReceived(String(Number(first!.amount) || 0));
      setCardAmount(String(Number(second!.amount) || 0));
      setCardRef(first!.cardReferenceNumber?.trim() ?? '');
      setPaymentAccountId('');
    } else {
      const first = payablePayments[0];
      setPaymentMethod(first ? methodIdFor(first) : '');
      setPaymentAccountId(first?.accountId ?? '');
      setCardRef(first?.cardReferenceNumber?.trim() ?? '');
      setSplitMethod1('');
      setSplitMethod2('');
      setSplitFirstAccountId('');
      setSplitSecondAccountId('');
    }
    setAppliedExchangeCredit(null);
    setExchangeRefInput('');
    setExchangeLookupError('');
  }, [open, editingSaleId, editSaleDetail, paymentMethods]);
  /* eslint-enable react-hooks/set-state-in-effect */

  const { data: exchangeCredits = [], isFetching: exchangeCreditsFetching } = useQuery<
    ExchangeCreditOption[]
  >({
    queryKey: ['exchange-credits', customer?.id ?? ''],
    queryFn: async () => {
      if (!customer?.id) return [];
      const res = await fetch(
        `/api/store/returns/exchange-credits?customerId=${encodeURIComponent(customer.id)}`,
      );
      if (!res.ok) return [];
      const json = (await res.json()) as {
        success: boolean;
        data?: { credits?: ExchangeCreditOption[] };
      };
      return json.data?.credits ?? [];
    },
    enabled: open && Boolean(customer?.id),
    staleTime: 0,
  });
  const exchangeCreditOptions = useMemo(() => {
    if (
      !appliedExchangeCredit ||
      exchangeCredits.some((credit) => credit.id === appliedExchangeCredit.id)
    ) {
      return exchangeCredits;
    }
    return [appliedExchangeCredit, ...exchangeCredits];
  }, [appliedExchangeCredit, exchangeCredits]);

  async function applyExchangeRef() {
    const reference = exchangeRefInput.trim();
    if (!reference) {
      setExchangeLookupError('Enter a return reference.');
      return;
    }
    setExchangeLookupPending(true);
    setExchangeLookupError('');
    try {
      const params = new URLSearchParams({ ref: reference });
      if (customer?.id) params.set('customerId', customer.id);
      const res = await fetch(
        `/api/store/returns/exchange-credits?${params.toString()}`,
      );
      const json = (await res.json().catch(() => null)) as {
        success?: boolean;
        data?: { credit?: ExchangeCreditOption };
        error?: { message?: string };
      } | null;
      if (!res.ok || !json?.success || !json.data?.credit) {
        throw new Error(
          json?.error?.message ??
            'Could not find an open exchange credit for this return.',
        );
      }
      setAppliedExchangeCredit(json.data.credit);
      setExchangeRefInput('');
      setExchangeLookupError('');
    } catch (error) {
      setExchangeLookupError(
        error instanceof Error
          ? error.message
          : 'Could not find an open exchange credit for this return.',
      );
    } finally {
      setExchangeLookupPending(false);
    }
  }

  const selectableMethods = useMemo(
    () =>
      paymentMethods.filter(
        (method) =>
          method.accounts.length > 0 &&
          (method.behavior !== 'LANKAQR' || (lankaQrEnabled && lankaQr.enabled)),
      ),
    [paymentMethods, lankaQrEnabled, lankaQr.enabled],
  );

  const splitMethodOptions = useMemo(
    () =>
      selectableMethods.filter(
        (method) =>
          method.allowSplit &&
          (method.behavior !== 'COD' || deliverToCustomer) &&
          (method.behavior !== 'LANKAQR' || lankaQr.allowSplit),
      ),
    [selectableMethods, deliverToCustomer, lankaQr.allowSplit],
  );

  const isSplitMode = paymentMethod === SPLIT_MODE;
  const allowedSingleMethods = useMemo(
    () =>
      selectableMethods.filter(
        (method) => method.behavior !== 'COD' || deliverToCustomer,
      ),
    [selectableMethods, deliverToCustomer],
  );
  const effectiveMethod =
    allowedSingleMethods.find((method) => method.id === paymentMethod) ??
    allowedSingleMethods.find((method) => method.behavior === 'CASH') ??
    allowedSingleMethods[0] ??
    null;

  /** The account a method will settle into: explicit choice, else its default. */
  const accountFor = (method: PaymentMethodOption | null, selectedId: string) => {
    const options = method?.accounts ?? [];
    if (selectedId && options.some((account) => account.id === selectedId)) {
      return { options, id: selectedId };
    }
    const fallback = options.find((account) => account.isDefault) ?? options[0];
    return { options, id: fallback?.id ?? '' };
  };

  const primaryAccount = accountFor(effectiveMethod, paymentAccountId);

  // Each split leg has its own payment method + account dropdowns; changing a
  // method clears that leg's account so the new method picks its default/first.
  const splitFirstMethod =
    splitMethodOptions.find((method) => method.id === splitMethod1) ??
    splitMethodOptions.find((method) => method.behavior === 'CASH') ??
    splitMethodOptions[0] ??
    null;
  const splitSecondMethod =
    splitMethodOptions.find((method) => method.id === splitMethod2) ??
    splitMethodOptions.find((method) => method.id !== splitFirstMethod?.id) ??
    splitMethodOptions.find(
      (method) => method.id === splitFirstMethod?.id && method.accounts.length > 1,
    ) ??
    null;
  const splitUsesCod =
    isSplitMode &&
    (splitFirstMethod?.behavior === 'COD' || splitSecondMethod?.behavior === 'COD');

  const splitFirstAccountOptions = splitFirstMethod?.accounts ?? [];
  const splitFirstAccount =
    splitFirstAccountOptions.find((account) => account.id === splitFirstAccountId) ??
    splitFirstAccountOptions.find((account) => account.isDefault) ??
    splitFirstAccountOptions[0];
  const splitSecondAccountOptions = (splitSecondMethod?.accounts ?? []).filter(
    (account) => account.id !== splitFirstAccount?.id,
  );
  const splitSecondAccount =
    splitSecondAccountOptions.find((account) => account.id === splitSecondAccountId) ??
    splitSecondAccountOptions.find((account) => account.isDefault) ??
    splitSecondAccountOptions[0];
  const accountsReady = isSplitMode
    ? Boolean(splitFirstMethod && splitSecondMethod && splitFirstAccount && splitSecondAccount)
    : Boolean(effectiveMethod && primaryAccount.id);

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
        showOnPos: 'true',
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

  // Local preview mirrors createSale for instant feedback while the server
  // quote (which also evaluates automatic promotions) is loading.
  const localTotals = useMemo(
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

  const manualDiscountValue = useMemo(() => {
    const parsed = Number.parseFloat(cartDiscount);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
  }, [cartDiscount]);

  const quotePayload = useMemo(() => {
    if (cart.length === 0) return null;
    return {
      lines: cart.map((item) => ({
        variantId: item.variantId,
        quantity: item.quantity,
        discountPercent: item.discountPercent,
      })),
      cartDiscountAmount: manualDiscountValue,
      manualCartDiscountAmount: manualDiscountValue,
      ...(customer?.id ? { customerId: customer.id } : {}),
      deliveryCharge: deliverToCustomer ? parseFloat(deliveryCharge) || 0 : 0,
    };
  }, [cart, manualDiscountValue, customer, deliverToCustomer, deliveryCharge]);

  const quoteQuery = useQuery<SaleQuoteResponse>({
    queryKey: ['sale-quote', quotePayload],
    queryFn: async () => {
      const res = await fetch('/api/store/sales/quote', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(quotePayload),
      });
      const json = (await res.json().catch(() => null)) as {
        success?: boolean;
        data?: SaleQuoteResponse;
        error?: { message?: string };
      } | null;
      if (!res.ok || !json?.success || !json.data) {
        throw new Error(json?.error?.message ?? 'Could not calculate the sale total');
      }
      return json.data;
    },
    enabled: open && quotePayload !== null,
    staleTime: 0,
  });

  const quote = quotePayload ? quoteQuery.data : undefined;
  const quoteReady =
    quotePayload === null || (Boolean(quote) && !quoteQuery.isFetching && !quoteQuery.isError);
  const cartSubtotal = quote?.subtotal ?? localTotals.subtotal;
  const manualDiscountAmt = quote?.manualDiscount ?? (quote ? 0 : localTotals.discountAmount);
  const appliedPromotions = quote?.appliedPromotions ?? [];
  const deliveryAmt = quote?.deliveryCharge ?? localTotals.deliveryCharge;
  const taxAmountNum = quote?.taxAmount ?? localTotals.taxAmount;
  const total = quote?.total ?? localTotals.total;
  const taxRatesApplied = quote?.taxRatesApplied ?? localTotals.taxRatesApplied;
  const taxLabel = taxRatesApplied.length === 1 ? `Tax (${taxRatesApplied[0]}%)` : 'Tax';
  const exchangeCreditApplied = appliedExchangeCredit
    ? Math.min(
        Math.max(Number(appliedExchangeCredit.refundAmount) || 0, 0),
        Math.max(total, 0),
      )
    : 0;
  const exchangeCreditRemainder = appliedExchangeCredit
    ? Math.max(
        (Number(appliedExchangeCredit.refundAmount) || 0) - Math.max(total, 0),
        0,
      )
    : 0;
  const amountDue = Number(Math.max(total - exchangeCreditApplied, 0).toFixed(2));

  const addVariant = useCallback((product: Product, variant: ProductVariant) => {
    if (variant.stockQuantity <= 0) return;
    const desc = [variant.form, variant.packSize].filter(Boolean).join(' / ') || 'Default';
    setCart((prev) => {
      const existing = prev.find((i) => i.variantId === variant.id);
      if (existing) {
        if (existing.quantity >= variant.stockQuantity) {
          return prev.map((i) =>
            i.variantId === variant.id ? { ...i, stockQuantity: variant.stockQuantity } : i,
          );
        }
        return prev.map((i) =>
          i.variantId === variant.id
            ? {
                ...i,
                stockQuantity: variant.stockQuantity,
                quantity: Math.min(i.quantity + 1, variant.stockQuantity),
              }
            : i,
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
          stockQuantity: variant.stockQuantity,
          unitShortLabel: variant.unitShortLabel,
          unitAllowDecimal: variant.unitAllowDecimal,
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
        cartDiscountAmount: manualDiscountValue,
        manualCartDiscountAmount: manualDiscountValue,
        expectedTotalAmount: total,
        deliveryCharge: deliveryAmt,
      };
      // Guest / walk-in sales send no customerId and flag themselves explicitly
      // so the POS-requires-a-customer guard is relaxed on purpose.
      if (customer) {
        body.customerId = customer.id;
      } else if (isEditMode) {
        body.customerId = null;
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
      if (appliedExchangeCredit && !isEditMode) {
        body.linkedReturnId = appliedExchangeCredit.id;
      }
      const fullyCoveredByExchange =
        !isEditMode && appliedExchangeCredit !== null && amountDue <= 0.004;
      if (fullyCoveredByExchange) {
        body.paymentMethod = 'EXCHANGE_CREDIT';
      } else if (isSplitMode) {
        body.paymentMethod = 'SPLIT';
        if (splitFirstMethod && splitSecondMethod && splitFirstAccount && splitSecondAccount) {
          body.splitLegs = [
            {
              accountId: splitFirstAccount.id,
              method: splitFirstMethod.legacyMethod,
              paymentMethodId: splitFirstMethod.id,
              amount: parseFloat(cashReceived),
            },
            {
              accountId: splitSecondAccount.id,
              method: splitSecondMethod.legacyMethod,
              paymentMethodId: splitSecondMethod.id,
              amount: parseFloat(cardAmount),
            },
          ];
        }
        if (cardRef.trim()) body.cardReferenceNumber = cardRef.trim();
      } else if (effectiveMethod) {
        body.paymentMethod = effectiveMethod.legacyMethod;
        body.paymentMethodId = effectiveMethod.id;
        if (primaryAccount.id) {
          body.paymentAccountId = primaryAccount.id;
        }
        if (effectiveMethod.behavior === 'CASH') {
          // New Sale records cash as the exact amount still due after any
          // exchange credit; there is no separate cash-received input.
          body.cashReceived = amountDue;
        }
        if (effectiveMethod.behavior !== 'CASH' && cardRef.trim()) {
          body.cardReferenceNumber = cardRef.trim();
        }
      }

      if (deliverToCustomer) {
        body.deliverToCustomer = true;
        body.deliveryAddress = {
          fullName: deliveryAddress.fullName.trim(),
          phone: deliveryAddress.phone.trim(),
          ...(deliveryAddress.phone2.trim()
            ? { phone2: deliveryAddress.phone2.trim() }
            : {}),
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
        };
      }

      const res = await fetch(
        isEditMode ? `/api/store/sales/${editingSaleId}` : '/api/store/sales',
        {
          method: isEditMode ? 'PATCH' : 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        },
      );
      const json = (await res.json()) as { success: boolean; error?: { message: string } };
      if (!json.success) {
        throw new Error(json.error?.message ?? (isEditMode ? 'Failed to update sale' : 'Failed to create sale'));
      }
      return json;
    },
    onSuccess: () => {
      toast.success(isEditMode ? 'Sale updated successfully' : 'Sale recorded successfully');
      // `saleQueryKey()` is the same prefix SaleHistoryTable reads, so the list
      // refetches in place - no manual reload, no stale row.
      void qc.invalidateQueries({ queryKey: saleQueryKey() });
      void qc.invalidateQueries({ queryKey: ['exchange-credits'] });
      if (isEditMode) {
        void qc.invalidateQueries({ queryKey: ['pending-deliveries'] });
        void qc.invalidateQueries({ queryKey: ['deliveries'] });
        void qc.invalidateQueries({ queryKey: ['reconciliation'] });
        void qc.invalidateQueries({ queryKey: ['payment-accounts'] });
        void qc.invalidateQueries({ queryKey: ['sale-edit-detail', editingSaleId] });
      }
      onSuccess?.();
      resetForm();
      onOpenChange(false);
    },
    onError: (err) => {
      toast.error(
        err instanceof Error
          ? err.message
          : isEditMode
            ? 'Failed to update sale'
            : 'Failed to create sale',
      );
    },
  });

  function resetForm() {
    editPrefillKeyRef.current = null;
    setEditBlockedMessage(null);
    setSearch('');
    setCart([]);
    setCartDiscount('');
    setPaymentMethod('');
    setAppliedExchangeCredit(null);
    setExchangeRefInput('');
    setExchangeLookupError('');
    setExchangeLookupPending(false);
    setCashReceived('');
    setCardRef('');
    setCardAmount('');
    setCustomer(null);
    setSaleDate(toYMD(new Date()));
    setDeliveryCharge('');
    setPaymentAccountId('');
    setSplitMethod1('');
    setSplitMethod2('');
    setSplitFirstAccountId('');
    setSplitSecondAccountId('');
    setDeliverToCustomer(false);
    setDeliveryAddress(EMPTY_DELIVERY_ADDRESS);
  }

  const cashNum = parseFloat(cashReceived) || 0;
  const cardNum = parseFloat(cardAmount) || 0;
  // COD sales are collected by the courier on delivery, so they always need
  // "Deliver to customer" + a valid address to create the dispatch record.
  // The same rule applies when COD is one leg of a split payment.
  const isCodMethod = !isSplitMode && effectiveMethod?.behavior === 'COD';
  const codDeliveryRequired = isCodMethod || splitUsesCod;

  const methodNeedsReference = (method: PaymentMethodOption | null) =>
    Boolean(
      method &&
        (method.requiresReference ||
          (method.behavior === 'LANKAQR' && lankaQr.referenceRequired)),
    );
  const referenceRequired = isSplitMode
    ? [splitFirstMethod, splitSecondMethod].some((method) => methodNeedsReference(method))
    : methodNeedsReference(effectiveMethod);

  const isPaymentValid =
    cart.length > 0 &&
    quoteReady &&
    accountsReady &&
    (isSplitMode
      ? cashNum > 0 &&
        cardNum > 0 &&
        Math.abs(cashNum + cardNum - amountDue) < 0.01 &&
        (!referenceRequired || cardRef.trim().length > 0)
      : effectiveMethod
        ? effectiveMethod.behavior === 'CASH'
          ? true
          : !referenceRequired || cardRef.trim().length > 0
        : false);

  const deliveryPhoneValid = isValidSriLankaPhone(deliveryAddress.phone);
  const deliveryPhone2Valid =
    deliveryAddress.phone2.trim().length === 0 ||
    isValidSriLankaPhone(deliveryAddress.phone2);
  const deliveryPhoneError =
    deliverToCustomer &&
    deliveryAddress.phone.trim().length > 0 &&
    !deliveryPhoneValid;
  const deliveryPhone2Error =
    deliverToCustomer &&
    deliveryAddress.phone2.trim().length > 0 &&
    !deliveryPhone2Valid;
  const deliveryAddressValid =
    !(codDeliveryRequired && !deliverToCustomer) &&
    (!deliverToCustomer ||
      (deliveryAddress.fullName.trim().length > 0 &&
        deliveryPhoneValid &&
        deliveryPhone2Valid &&
        deliveryAddress.addressLine1.trim().length > 0 &&
        deliveryAddress.cityName.trim().length > 0));

  const accountTypeLabel = (type: PaymentMethodAccountOption['type']) =>
    type === 'CASH'
      ? 'Cash'
      : type === 'CREDIT_CARD'
        ? 'Card'
        : type === 'BANK'
          ? 'Bank'
          : type === 'PAYMENT_GATEWAY'
            ? 'Payment Gateway'
            : type === 'WALLET'
              ? 'Wallet'
              : type === 'COURIER'
                ? 'Courier'
                : type;
  const formatAccountOption = (account: PaymentMethodAccountOption) => {
    const typeLabel = accountTypeLabel(account.type);
    const base =
      account.name.trim().toLowerCase() === typeLabel.toLowerCase()
        ? account.name
        : `${account.name} · ${typeLabel}`;
    return account.isDefault ? `${base} · Default` : base;
  };
  const splitHasQr =
    isSplitMode &&
    [splitFirstMethod, splitSecondMethod].some((method) => method?.behavior === 'LANKAQR');
  const isQrReference = effectiveMethod?.behavior === 'LANKAQR' || splitHasQr;
  const splitReferenceLabel = splitHasQr ? 'QR Reference' : 'Payment Reference';
  const referenceFieldVisible =
    isSplitMode ||
    Boolean(
      effectiveMethod &&
        (effectiveMethod.requiresReference ||
          (effectiveMethod.behavior !== 'CASH' && effectiveMethod.behavior !== 'COD')),
    );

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

  function applyCustomerToDelivery(next: PickedCustomer, replace: boolean) {
    setDeliveryAddress((prev) => {
      const nextCityName = next.city?.trim() || (replace ? '' : prev.cityName);
      const matchedCity = nextCityName
        ? cities.find(
            (city) => city.name.trim().toLowerCase() === nextCityName.trim().toLowerCase(),
          )
        : undefined;
      const mappedDistrict =
        matchedCity?.districtId != null
          ? districts.find((district) => district.id === matchedCity.districtId)
          : undefined;
      const phone = normalizeSriLankaPhone(next.phone) ?? next.phone;
      const phone2 = next.phone2
        ? (normalizeSriLankaPhone(next.phone2) ?? next.phone2)
        : replace
          ? ''
          : prev.phone2;
      return {
        ...prev,
        fullName: next.name.trim() || (replace ? '' : prev.fullName),
        phone,
        phone2,
        addressLine1: next.address?.trim() || (replace ? '' : prev.addressLine1),
        cityName: matchedCity?.name ?? nextCityName,
        cityId: matchedCity?.id ?? (replace ? undefined : prev.cityId),
        districtName:
          mappedDistrict?.text ??
          matchedCity?.districtName ??
          (replace ? '' : prev.districtName),
        districtId:
          mappedDistrict?.id ??
          matchedCity?.districtId ??
          (replace ? undefined : prev.districtId),
      };
    });
  }

  function handleFulfilmentChange(nextDeliver: boolean) {
    if (nextDeliver === deliverToCustomer) return;
    setDeliverToCustomer(nextDeliver);
    if (nextDeliver) {
      if (customer) {
        applyCustomerToDelivery(customer, false);
      } else {
        setDeliveryAddress((prev) => ({
          ...prev,
          fullName: prev.fullName || '',
          phone: prev.phone || '',
        }));
      }
      return;
    }
    setDeliveryCharge('');
    // COD is only selectable while Deliver to customer is on.
    if (selectableMethods.find((method) => method.id === paymentMethod)?.behavior === 'COD') {
      setPaymentMethod('');
    }
    if (selectableMethods.find((method) => method.id === splitMethod1)?.behavior === 'COD') {
      setSplitMethod1('');
    }
    if (selectableMethods.find((method) => method.id === splitMethod2)?.behavior === 'COD') {
      setSplitMethod2('');
    }
  }

  const canSubmit =
    isPaymentValid &&
    deliveryAddressValid &&
    accountsReady &&
    !isPending &&
    !editBlockedMessage &&
    (!isEditMode || Boolean(editSaleDetail));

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
          <SheetTitle className="font-display text-espresso">
            {isEditMode ? 'Edit Sale' : 'Record Sale'}
          </SheetTitle>
        </SheetHeader>

        <div className="flex flex-1 flex-col gap-4 overflow-y-auto px-4 py-4">
          {editBlockedMessage && (
            <p
              role="alert"
              className="rounded-lg border border-[#E7B4B3] bg-[#FCE9E8] px-3 py-2 font-body text-xs text-[#9B2226]"
            >
              {editBlockedMessage}
            </p>
          )}
          {isEditMode && !editSaleDetail && (
            <p className="font-body text-xs text-sand-ink">Loading sale details...</p>
          )}
          {/* Customer (or guest / walk-in) + selling date */}
          <div className="grid gap-3 sm:grid-cols-2">
            <CustomerPicker
              value={customer}
              onChange={(next) => {
                setCustomer(next);
                if (next) applyCustomerToDelivery(next, true);
                setAppliedExchangeCredit((current) => {
                  if (!current) return null;
                  if (current.customerId && current.customerId !== next?.id) return null;
                  return current;
                });
                setExchangeLookupError('');
              }}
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

          {/* Exchange credit: always-available Return Ref lookup + customer credits */}
          <div className={isEditMode ? 'hidden' : 'border-mist rounded-lg border p-3'}>
            <Label
              htmlFor="exchange-ref-input"
              className="text-espresso block text-xs font-semibold"
            >
              Exchange Credit
            </Label>
            <p className="text-sand-ink mt-0.5 font-body text-[11px]">
              Enter the Return Ref from an exchange receipt to apply its credit.
            </p>
            <div className="mt-1.5 flex items-center gap-2">
              <Input
                id="exchange-ref-input"
                value={exchangeRefInput}
                onChange={(e) => {
                  setExchangeRefInput(e.target.value.toUpperCase());
                  if (exchangeLookupError) setExchangeLookupError('');
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    void applyExchangeRef();
                  }
                }}
                placeholder="Return Ref (e.g. CMXYL6JZ)"
                className="font-mono"
                autoComplete="off"
                disabled={isPending || exchangeLookupPending}
              />
              <Button
                type="button"
                variant="outline"
                onClick={() => void applyExchangeRef()}
                disabled={!exchangeRefInput.trim() || isPending || exchangeLookupPending}
              >
                {exchangeLookupPending && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />}
                Apply
              </Button>
            </div>
            {exchangeLookupError && (
              <p role="alert" className="mt-1 font-body text-xs text-[#9B2226]">
                {exchangeLookupError}
              </p>
            )}
            {appliedExchangeCredit && (
              <div className="border-mist/60 bg-linen/40 mt-2 flex items-center justify-between gap-2 rounded-md border px-2.5 py-2">
                <div className="min-w-0">
                  <p className="text-espresso truncate font-body text-xs font-medium">
                    Return {appliedExchangeCredit.ref} ·{' '}
                    {formatRupee(Number(appliedExchangeCredit.refundAmount))}
                  </p>
                  <p className="text-sand-ink font-body text-[11px]">
                    Original Sale {appliedExchangeCredit.originalSaleRef}
                    {appliedExchangeCredit.customerName
                      ? ` · ${appliedExchangeCredit.customerName}`
                      : ''}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setAppliedExchangeCredit(null);
                    setExchangeLookupError('');
                  }}
                  className="shrink-0 font-body text-[11px] text-[#9B2226] transition-colors hover:text-[#9B2226]/80"
                >
                  Remove
                </button>
              </div>
            )}
            {appliedExchangeCredit &&
              cart.length > 0 &&
              exchangeCreditRemainder > 0 &&
              !customer && (
                <p className="mt-1.5 font-body text-[11px] text-[#9B2226]">
                  This credit is more than the sale total. Link a customer to keep the
                  remainder as store credit.
                </p>
              )}
            {customer && (exchangeCreditsFetching || exchangeCreditOptions.length > 0) && (
              <div className="mt-3">
                <Label
                  htmlFor="exchange-credit-select"
                  className="text-espresso block text-xs font-semibold"
                >
                  Open credits for this customer
                </Label>
                <Select
                  value={appliedExchangeCredit?.id ?? 'NONE'}
                  onValueChange={(value) => {
                    if (value === 'NONE') {
                      setAppliedExchangeCredit(null);
                    } else {
                      setAppliedExchangeCredit(
                        exchangeCreditOptions.find((credit) => credit.id === value) ?? null,
                      );
                    }
                    setExchangeLookupError('');
                  }}
                >
                  <SelectTrigger id="exchange-credit-select" className="border-mist mt-1.5 w-full">
                    <SelectValue
                      placeholder={
                        exchangeCreditsFetching
                          ? 'Loading exchange credits…'
                          : 'Do not use exchange credit'
                      }
                    />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="NONE">Do not use exchange credit</SelectItem>
                    {exchangeCreditOptions.map((credit) => (
                      <SelectItem key={credit.id} value={credit.id}>
                        Return {credit.ref} · {formatRupee(Number(credit.refundAmount))} (Sale{' '}
                        {credit.originalSaleRef})
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <p className="text-sand-ink mt-1 font-body text-[11px]">
                  Applies this customer&apos;s exchange credit to the sale total. Any remaining
                  value stays as store credit for the customer.
                </p>
              </div>
            )}
          </div>

          {/* Fulfilment: in-store counter sale or deliver to customer */}
          <div className="border-mist rounded-lg border p-3">
            <div role="radiogroup" aria-label="Sale fulfilment" className="grid gap-2">
              <label
                className={`flex cursor-pointer items-start gap-2.5 rounded-lg border p-3 transition-colors ${
                  !deliverToCustomer
                    ? 'border-espresso bg-linen/40'
                    : 'border-mist hover:border-espresso/40 bg-linen/40'
                }`}
              >
                <input
                  type="radio"
                  id="sale-in-store"
                  name="sale-fulfilment"
                  checked={!deliverToCustomer}
                  onChange={() => handleFulfilmentChange(false)}
                  disabled={isPending}
                  className="mt-0.5 h-4 w-4 accent-[#3D2C1E]"
                />
                <span>
                  <span className="text-espresso block text-sm font-semibold">In-store</span>
                  <span className="text-sand-ink block text-xs">
                    Sell at the counter. No delivery is created and the courier collects nothing.
                  </span>
                </span>
              </label>

              <label
                className={`flex cursor-pointer items-start gap-2.5 rounded-lg border p-3 transition-colors ${
                  deliverToCustomer
                    ? 'border-espresso bg-linen/40'
                    : 'border-mist hover:border-espresso/40 bg-linen/40'
                }`}
              >
                <input
                  type="radio"
                  id="deliver-to-customer"
                  name="sale-fulfilment"
                  checked={deliverToCustomer}
                  onChange={() => handleFulfilmentChange(true)}
                  disabled={isPending}
                  className="mt-0.5 h-4 w-4 accent-[#3D2C1E]"
                />
                <span>
                  <span className="text-espresso block text-sm font-semibold">
                    Deliver to customer
                  </span>
                  <span className="text-sand-ink block text-xs">
                    Creates a delivery in Deliveries &amp; Dispatch. For COD the courier collects goods +
                    delivery charge on delivery; prepaid sales collect nothing and the Delivery
                    Charge is used as the shipping fee.
                  </span>
                </span>
              </label>
            </div>

            {deliverToCustomer && (
              <div className="mt-3 grid gap-3 sm:grid-cols-2">
                <div className="sm:col-span-2">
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
                    Phone 1 *
                  </Label>
                  <Input
                    id="delivery-phone"
                    type="tel"
                    inputMode="tel"
                    value={deliveryAddress.phone}
                    onChange={(e) =>
                      setDeliveryAddress((prev) => ({ ...prev, phone: e.target.value }))
                    }
                    placeholder="07XXXXXXXX"
                    maxLength={20}
                    disabled={isPending}
                    aria-invalid={deliveryPhoneError}
                    aria-describedby={deliveryPhoneError ? 'delivery-phone-error' : undefined}
                  />
                  {deliveryPhoneError && (
                    <p id="delivery-phone-error" className="text-terracotta mt-1 text-xs">
                      {SRI_LANKA_PHONE_ERROR}
                    </p>
                  )}
                </div>
                <div>
                  <Label htmlFor="delivery-phone-2" className="mb-1.5 block text-xs font-semibold">
                    Phone 2{' '}
                    <span className="text-sand-ink font-normal">(optional)</span>
                  </Label>
                  <Input
                    id="delivery-phone-2"
                    type="tel"
                    inputMode="tel"
                    value={deliveryAddress.phone2}
                    onChange={(e) =>
                      setDeliveryAddress((prev) => ({ ...prev, phone2: e.target.value }))
                    }
                    placeholder="07XXXXXXXX"
                    maxLength={20}
                    disabled={isPending}
                    aria-invalid={deliveryPhone2Error}
                    aria-describedby={deliveryPhone2Error ? 'delivery-phone-2-error' : undefined}
                  />
                  {deliveryPhone2Error && (
                    <p id="delivery-phone-2-error" className="text-terracotta mt-1 text-xs">
                      {SRI_LANKA_PHONE_ERROR}
                    </p>
                  )}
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
                {!deliveryAddressValid && (
                  <p className="text-terracotta sm:col-span-2 text-xs">
                    Recipient name, valid phone number, address and city are required when
                    delivering.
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
                  product.variants.map((variant) => {
                    const outOfStock = variant.stockQuantity <= 0;
                    const inCartQuantity =
                      cart.find((item) => item.variantId === variant.id)?.quantity ?? 0;
                    const stockLimitReached =
                      !outOfStock && inCartQuantity >= variant.stockQuantity;
                    const cannotAdd = outOfStock || stockLimitReached;
                    return (
                      <button
                        key={variant.id}
                        type="button"
                        disabled={cannotAdd}
                        aria-disabled={cannotAdd}
                        title={
                          outOfStock
                            ? 'Out of stock - cannot add to sale'
                            : stockLimitReached
                              ? `Only ${variant.stockQuantity} in stock`
                              : undefined
                        }
                        onClick={() => {
                          if (!cannotAdd) addVariant(product, variant);
                        }}
                        className={`flex w-full items-center gap-2.5 px-3 py-2 text-left text-sm transition-colors ${
                          cannotAdd
                            ? 'bg-linen/30 cursor-not-allowed opacity-60'
                            : 'hover:bg-linen'
                        }`}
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
                        <div className="ml-3 shrink-0 text-right">
                          <span className="text-espresso block text-sm font-semibold">
                            {formatRupee(parseFloat(variant.retailPrice))}
                            {variant.unitShortLabel ? (
                              <span className="text-sand-ink ml-1 text-[10px] font-normal">
                                / {variant.unitShortLabel}
                              </span>
                            ) : null}
                          </span>
                          {(outOfStock || stockLimitReached) && (
                            <span className="font-body block text-[10px] font-semibold text-[#9B2226]">
                              {outOfStock ? 'Out of stock' : 'Max stock in cart'}
                            </span>
                          )}
                        </div>
                      </button>
                    );
                  }),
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
                      {roundQuantity(item.quantity) >= roundQuantity(item.stockQuantity) && (
                        <span className="font-medium text-[#9B2226]">
                          {' '}
                          · Max stock ({formatQuantityWithUnit(item.stockQuantity, item.unitShortLabel)})
                        </span>
                      )}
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
                                ? { ...i, quantity: roundQuantity(i.quantity - 1) }
                                : i,
                            )
                            .filter((i) => i.quantity > 0),
                        )
                      }
                      className="border-mist text-sand-ink hover:border-terracotta hover:text-terracotta flex h-6 w-6 items-center justify-center rounded border transition-colors"
                    >
                      <Minus className="h-3 w-3" />
                    </button>
                    {item.unitAllowDecimal ? (
                      <div className="flex items-center gap-1">
                        <RecordSaleQuantityInput
                          value={item.quantity}
                          max={item.stockQuantity}
                          unitLabel={item.unitShortLabel?.trim() || 'unit'}
                          onChange={(next) =>
                            setCart((prev) =>
                              prev.map((i) =>
                                i.variantId === item.variantId
                                  ? {
                                      ...i,
                                      quantity: roundQuantity(
                                        Math.min(next, i.stockQuantity),
                                      ),
                                    }
                                  : i,
                              ),
                            )
                          }
                        />
                        <span className="text-sand-ink text-xs">
                          {item.unitShortLabel?.trim() || 'unit'}
                        </span>
                      </div>
                    ) : (
                      <span className="text-espresso w-6 text-center text-sm font-semibold">
                        {item.quantity}
                      </span>
                    )}
                    <button
                      type="button"
                      disabled={roundQuantity(item.quantity) >= roundQuantity(item.stockQuantity)}
                      title={
                        roundQuantity(item.quantity) >= roundQuantity(item.stockQuantity)
                          ? `Only ${formatQuantityWithUnit(item.stockQuantity, item.unitShortLabel)} in stock`
                          : undefined
                      }
                      onClick={() =>
                        setCart((prev) =>
                          prev.map((i) =>
                            i.variantId === item.variantId
                              ? {
                                  ...i,
                                  quantity: roundQuantity(
                                    Math.min(i.quantity + 1, i.stockQuantity),
                                  ),
                                }
                              : i,
                          ),
                        )
                      }
                      className={`border-mist flex h-6 w-6 items-center justify-center rounded border transition-colors ${
                        roundQuantity(item.quantity) >= roundQuantity(item.stockQuantity)
                          ? 'text-sand-ink/40 cursor-not-allowed opacity-40'
                          : 'text-sand-ink hover:border-terracotta hover:text-terracotta'
                      }`}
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
                {appliedPromotions.map((promotion, index) => (
                  <div
                    key={`${promotion.promotionId}-${index}`}
                    className="text-terracotta flex justify-between gap-2 px-3 py-1.5"
                    data-testid="sale-promotion-row"
                  >
                    <dt>{promotion.label}</dt>
                    <dd className="shrink-0">-{formatRupee(Number(promotion.discountAmount))}</dd>
                  </div>
                ))}
                {manualDiscountAmt > 0 && (
                  <div className="text-terracotta flex justify-between px-3 py-1.5">
                    <dt>Manual Discount</dt>
                    <dd>-{formatRupee(manualDiscountAmt)}</dd>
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
                {exchangeCreditApplied > 0 && (
                  <div className="text-espresso flex justify-between px-3 py-1.5">
                    <dt>Exchange credit</dt>
                    <dd className="font-medium">−{formatRupee(exchangeCreditApplied)}</dd>
                  </div>
                )}
                {exchangeCreditApplied > 0 && (
                  <div className="border-mist/40 flex justify-between border-t px-3 py-2">
                    <dt className="text-espresso font-semibold">Amount due</dt>
                    <dd className="text-espresso text-base font-bold">
                      {formatRupee(amountDue)}
                    </dd>
                  </div>
                )}
              </dl>

              {quoteQuery.isFetching && cart.length > 0 && (
                <p className="text-sand-ink font-body text-[11px]">Updating total...</p>
              )}
              {quoteQuery.isError && (
                <p role="alert" className="font-body text-xs text-[#9B2226]">
                  {quoteQuery.error instanceof Error
                    ? quoteQuery.error.message
                    : 'Could not calculate the sale total. Try again.'}
                </p>
              )}

              {/* Payment method */}
              <div>
                <Label
                  htmlFor="sale-payment-method"
                  className="text-espresso mb-2 block text-xs font-semibold"
                >
                  Payment Method
                </Label>
                {selectableMethods.length === 0 ? (
                  <p className="text-terracotta text-xs">
                    No active payment method with an assigned account. Add an account and assign it
                    under Payment Accounts → Payment Methods.
                  </p>
                ) : (
                  <>
                    <Select
                      value={isSplitMode ? SPLIT_MODE : (effectiveMethod?.id ?? '')}
                      onValueChange={(value) => {
                        if (value === SPLIT_MODE) {
                          setPaymentMethod(SPLIT_MODE);
                          setPaymentAccountId('');
                          return;
                        }
                        setPaymentMethod(value);
                        setPaymentAccountId('');
                      }}
                    >
                      <SelectTrigger id="sale-payment-method" className="border-mist w-full">
                        <SelectValue placeholder="Select payment method" />
                      </SelectTrigger>
                      <SelectContent>
                        {selectableMethods.map((method) => {
                          const codLocked = method.behavior === 'COD' && !deliverToCustomer;
                          return (
                            <SelectItem
                              key={method.id}
                              value={method.id}
                              disabled={codLocked}
                            >
                              {method.name}
                              {codLocked ? ' (tick Deliver to customer)' : ''}
                            </SelectItem>
                          );
                        })}
                        {splitMethodOptions.length > 0 && (
                          <SelectItem value={SPLIT_MODE}>Split payment</SelectItem>
                        )}
                      </SelectContent>
                    </Select>
                    {!deliverToCustomer &&
                      selectableMethods.some((method) => method.behavior === 'COD') && (
                        <p className="text-sand-ink mt-1 font-body text-[11px]">
                          Tick &quot;Deliver to customer&quot; to enable COD.
                        </p>
                      )}
                  </>
                )}
              </div>

              {/* Payment accounts: every sale must post to real accounts */}
              {isSplitMode ? (
                <div className="grid gap-3 sm:grid-cols-2">
                  <div>
                    <Label className="text-espresso mb-1.5 block text-xs font-semibold">
                      Payment method 1
                    </Label>
                    <Select
                      value={splitFirstMethod?.id ?? ''}
                      onValueChange={(value) => {
                        setSplitMethod1(value);
                        setSplitFirstAccountId('');
                      }}
                      disabled={isPending}
                    >
                      <SelectTrigger className="w-full">
                        <SelectValue placeholder="Select method" />
                      </SelectTrigger>
                      <SelectContent>
                        {splitMethodOptions.map((method) => {
                          const duplicateCod =
                            method.behavior === 'COD' && splitSecondMethod?.behavior === 'COD';
                          return (
                            <SelectItem
                              key={method.id}
                              value={method.id}
                              disabled={duplicateCod}
                            >
                              {method.name}
                            </SelectItem>
                          );
                        })}
                      </SelectContent>
                    </Select>
                  </div>
                  <div>
                    <Label className="text-espresso mb-1.5 block text-xs font-semibold">
                      Payment account 1
                    </Label>
                    <Select
                      value={splitFirstAccount?.id ?? ''}
                      onValueChange={(accountId) => {
                        setSplitFirstAccountId(accountId);
                        if (accountId === splitSecondAccountId) setSplitSecondAccountId('');
                      }}
                      disabled={isPending || splitFirstAccountOptions.length === 0}
                    >
                      <SelectTrigger className="w-full">
                        <SelectValue placeholder="Select account" />
                      </SelectTrigger>
                      <SelectContent>
                        {splitFirstAccountOptions.map((account) => (
                          <SelectItem key={account.id} value={account.id}>
                            {formatAccountOption(account)}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    {splitFirstAccountOptions.length === 0 && (
                      <p className="text-terracotta mt-1 text-xs">
                        No active account assigned to payment method 1.
                      </p>
                    )}
                  </div>

                  <div>
                    <Label className="text-espresso mb-1.5 block text-xs font-semibold">
                      Payment method 2
                    </Label>
                    <Select
                      value={splitSecondMethod?.id ?? ''}
                      onValueChange={(value) => {
                        setSplitMethod2(value);
                        setSplitSecondAccountId('');
                      }}
                      disabled={isPending}
                    >
                      <SelectTrigger className="w-full">
                        <SelectValue placeholder="Select method" />
                      </SelectTrigger>
                      <SelectContent>
                        {splitMethodOptions.map((method) => {
                          const duplicateCod =
                            method.behavior === 'COD' && splitFirstMethod?.behavior === 'COD';
                          return (
                            <SelectItem
                              key={method.id}
                              value={method.id}
                              disabled={duplicateCod}
                            >
                              {method.name}
                            </SelectItem>
                          );
                        })}
                      </SelectContent>
                    </Select>
                  </div>
                  <div>
                    <Label className="text-espresso mb-1.5 block text-xs font-semibold">
                      Payment account 2
                    </Label>
                    <Select
                      value={splitSecondAccount?.id ?? ''}
                      onValueChange={setSplitSecondAccountId}
                      disabled={isPending || splitSecondAccountOptions.length === 0}
                    >
                      <SelectTrigger className="w-full">
                        <SelectValue placeholder="Select account" />
                      </SelectTrigger>
                      <SelectContent>
                        {splitSecondAccountOptions.map((account) => (
                          <SelectItem key={account.id} value={account.id}>
                            {formatAccountOption(account)}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    {splitSecondAccountOptions.length === 0 && (
                      <p className="text-terracotta mt-1 text-xs">
                        No active account available for payment method 2.
                      </p>
                    )}
                  </div>
                </div>
              ) : (
                <div>
                  <Label className="text-espresso mb-1.5 block text-xs font-semibold">
                    Payment account
                  </Label>
                  <Select
                    value={primaryAccount.id}
                    onValueChange={setPaymentAccountId}
                    disabled={
                      isPending || !effectiveMethod || primaryAccount.options.length === 0
                    }
                  >
                    <SelectTrigger className="w-full">
                      <SelectValue placeholder="Select account" />
                    </SelectTrigger>
                    <SelectContent>
                      {primaryAccount.options.map((account) => (
                        <SelectItem key={account.id} value={account.id}>
                          {formatAccountOption(account)}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  {effectiveMethod && primaryAccount.options.length === 0 && (
                    <p className="text-terracotta mt-1 text-xs">
                      No active account assigned to {effectiveMethod.name}. Add/assign one under
                      Payment Accounts → Payment Methods.
                    </p>
                  )}
                </div>
              )}

              {/* Split amounts */}
              {isSplitMode && (
                <div className="space-y-2">
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div>
                      <Label
                        htmlFor="split-first-amount"
                        className="text-espresso mb-1.5 block text-xs font-semibold"
                      >
                        First payment amount (LKR)
                      </Label>
                      <Input
                        id="split-first-amount"
                        type="number"
                        min="0"
                        step="0.01"
                        value={cashReceived}
                        onChange={(e) => setCashReceived(e.target.value)}
                        placeholder="0.00"
                      />
                    </div>
                    <div>
                      <Label
                        htmlFor="split-second-amount"
                        className="text-espresso mb-1.5 block text-xs font-semibold"
                      >
                        Second payment amount (LKR)
                      </Label>
                      <Input
                        id="split-second-amount"
                        type="number"
                        min="0"
                        step="0.01"
                        value={cardAmount}
                        onChange={(e) => setCardAmount(e.target.value)}
                        placeholder="0.00"
                      />
                    </div>
                  </div>
                  <p className="text-sand-ink text-xs">
                    Both amounts must add up to {formatRupee(amountDue)}.
                  </p>
                </div>
              )}

              {/* Card / QR / gateway reference */}
              {referenceFieldVisible && (
                <div>
                  <Label
                    htmlFor="card-ref"
                    className="text-espresso mb-1.5 block text-xs font-semibold"
                  >
                    {isSplitMode
                      ? splitReferenceLabel
                      : effectiveMethod?.behavior === 'LANKAQR'
                        ? 'QR Reference'
                        : `${effectiveMethod?.name ?? 'Payment'} Reference`}
                    {referenceRequired ? '' : ' (optional)'}
                  </Label>
                  <Input
                    id="card-ref"
                    value={cardRef}
                    onChange={(e) => setCardRef(e.target.value)}
                    placeholder={
                      isQrReference
                        ? 'Bank QR transaction reference'
                        : isSplitMode
                          ? referenceRequired
                            ? 'Enter payment reference'
                            : 'Reference (optional)'
                          : 'Approval / transaction reference'
                    }
                    maxLength={20}
                  />
                  {referenceRequired && cardRef.trim().length === 0 && (
                    <p className="text-sand-ink mt-1 text-xs">
                      Reference is required for this payment method.
                    </p>
                  )}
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
            {isEditMode ? 'Save Changes' : 'Record Sale'}
          </Button>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}
