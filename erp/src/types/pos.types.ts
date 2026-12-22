import type Decimal from 'decimal.js';

/** Payload assembled from the cart, ready to be sent minus payment-specific fields */
export interface CreateSalePayload {
  shiftId?: string;
  lines: Array<{
    variantId: string;
    quantity: number;
    discountPercent: number;
    /** Server re-resolves this; sent for diagnostics/evaluate parity. */
    categoryId?: string | undefined;
  }>;
  cartDiscountAmount: number;
  /** Manual cart discount before promotions; lets the API clamp correctly. */
  manualCartDiscountAmount?: number | undefined;
  /**
   * The sale total the terminal displayed. The API recomputes the total from
   * the lines/discounts/tax and rejects a mismatch (ARGUS #1122).
   */
  expectedTotalAmount?: number | undefined;
  authorizingManagerId?: string;
  customerId?: string | undefined;
  /**
   * Guest mode: the sale is attributed to no customer. The POS defaults to
   * this so a cashier can bill an anonymous walk-in without capturing any
   * details; sending `customerId` (or creating one inline) switches the sale
   * to an attributed sale instead.
   */
  isGuestSale?: boolean | undefined;
  splitLegMethod?: 'CARD' | 'BANK_TRANSFER' | 'LANKAQR' | undefined;
  appliedStoreCredit?: string | undefined;
  /** EXCHANGE return funding this replacement sale (ARGUS #93). */
  linkedReturnId?: string | undefined;
  appliedPromotions?: unknown | undefined;
  promoCode?: string | undefined;
  // Doc 33 / 34: zero-value reason + linked original order reference.
  zeroValueReason?: 'BANK_PAYMENT' | 'PRODUCT_REPLACEMENT' | 'COMPLIMENTARY_GIFT' | undefined;
  zeroValueLinkedOrderRef?: string | undefined;
}

/** Sale object returned by POST /api/store/sales on success */
export interface CompletedSale {
  id: string;
  totalAmount: number;
  paymentMethod: string;
  status: string;
  completedAt: string;
  changeGiven?: number | null;
  [key: string]: unknown;
}

/** Props shared across all payment modals */
export interface PaymentModalProps {
  open: boolean;
  onClose: () => void;
  onSaleComplete: (sale: CompletedSale) => void;
  totalAmount: Decimal;
  salePayload: CreateSalePayload;
}
