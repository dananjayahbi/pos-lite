import type { UserRole } from '@/generated/prisma/client';

export const PERMISSIONS = {
  SALE: {
    createSale: 'sale:create',
    viewSale: 'sale:view',
    voidSale: 'sale:void',
    refundSale: 'sale:refund',
    holdSale: 'sale:hold',
    resumeSale: 'sale:resume',
    reprintReceipt: 'sale:receipt:reprint',
    // Amending a COMPLETED sale's inert details (customer link, accounting
    // date, delivery charge). Line items/prices/tenders stay immutable — those
    // go through returns and voids. Derives to OWNER/MANAGER only, mirroring
    // the management ledger it is invoked from.
    editSale: 'sale:edit',
    // M31-02 (OBS-55): sending a receipt to an arbitrary phone number is not a
    // cashier capability. Managers/owners may send to any number; a cashier is
    // restricted to their own sale (enforced in the send-receipt route).
    sendReceipt: 'sale:receipt:send',
    // XC-03 (member OBS): the full sale-history ledger is a management view —
    // cashiers see their own sales in the POS, not the tenant-wide list. The
    // two sales pages and the list route each wrote this as an inline
    // `['OWNER','MANAGER']` comparison; one key expresses it once. CASHIER and
    // the other operational roles hold no SALE key beyond create/view/void/
    // refund/hold/resume/reprint, so only OWNER and MANAGER receive this.
    viewSaleHistory: 'sale:view_history',
    // XC-03 (member OBS): recording a sale WITHOUT an open POS shift is a
    // management capability (back-office entry). Cashiers transact through the
    // terminal and must always be on a shift, so they hold no such key.
    createSaleWithoutShift: 'sale:create_no_shift',
  },
  DISCOUNT: {
    applyDiscount: 'discount:apply',
    overrideDiscount: 'discount:override',
    viewDiscount: 'discount:view',
    createDiscountRule: 'discount:rule:create',
    editDiscountRule: 'discount:rule:edit',
  },
  PRODUCT: {
    createProduct: 'product:create',
    editProduct: 'product:edit',
    deleteProduct: 'product:delete',
    viewProduct: 'product:view',
    viewCostPrice: 'product:view_cost_price',
    archiveProduct: 'product:archive',
    importProduct: 'product:import',
    exportProduct: 'product:export',
  },
  STOCK: {
    adjustStock: 'stock:adjust',
    conductStockTake: 'stock:take',
    approveStockTake: 'stock:take:approve',
    viewStock: 'stock:view',
    transferStock: 'stock:transfer',
    viewStockValuation: 'stock:valuation:view',
  },
  CUSTOMER: {
    createCustomer: 'customer:create',
    editCustomer: 'customer:edit',
    deleteCustomer: 'customer:delete',
    viewCustomer: 'customer:view',
    viewCustomerBalance: 'customer:view_balance',
    mergeCustomer: 'customer:merge',
  },
  // M05-05 (OBS-51 / client decision D15): the broadcast composer family —
  // send plus the audience preview/count endpoints that serve it. Its own key
  // is required because CASHIER holds customer:create by design (OBS-4), so
  // gating the audience PII reads on the customer keys could not block it.
  // Derived sets mean OWNER + MANAGER get it automatically; CASHIER's
  // explicit list deliberately omits it.
  BROADCAST: {
    send: 'broadcast:send',
  },
  SUPPLIER: {
    createSupplier: 'supplier:create',
    editSupplier: 'supplier:edit',
    viewSupplier: 'supplier:view',
    createPurchaseOrder: 'purchase_order:create',
    receivePurchaseOrder: 'purchase_order:receive',
    approvePurchaseOrder: 'purchase_order:approve',
    cancelPurchaseOrder: 'purchase_order:cancel',
  },
  STAFF: {
    manageStaff: 'staff:manage',
    viewStaff: 'staff:view',
    openShift: 'shift:open',
    closeShift: 'shift:close',
    viewShift: 'shift:view',
    assignPermissions: 'staff:permissions:assign',
    viewAttendance: 'staff:attendance:view',
    // Adjust clock times and record Leave/Absent/Half Day for staff.
    manageAttendance: 'staff:attendance:manage',
  },
  PAYROLL: {
    viewPayroll: 'payroll:view',
    runPayroll: 'payroll:run',
    managePayrollSettings: 'payroll:settings:manage',
    // ARGUS #367: paying staff commissions moves real money and stays with the
    // owner by default (manager defaults exclude it).
    payCommission: 'payroll:commission:payout',
  },
  REPORT: {
    viewSalesReport: 'report:view_sales',
    viewProfitReport: 'report:view_profit',
    exportReport: 'report:export',
    viewCostReport: 'report:view_cost',
    viewTaxReport: 'report:view_tax',
    viewStockReport: 'report:view_stock',
    viewCashflowReport: 'report:view_cashflow',
    viewZeroValueReport: 'report:view_zero_value',
    viewRecoveryReport: 'report:view_recovery',
    viewCustomerReport: 'report:view_customers',
  },
  SETTINGS: {
    manageSettings: 'settings:manage',
    viewSettings: 'settings:view',
    manageTax: 'settings:tax',
    manageHardware: 'settings:hardware',
    manageUsers: 'settings:users',
    manageReceiptTemplate: 'settings:receipt_template',
    manageStoreProfile: 'settings:store_profile',
    // LankaQR / payment-terminal configuration (merchant identity, static QR
    // image, cashier instructions). Owned by management, not cashiers.
    managePayments: 'settings:payments',
    // Transactional email (Resend) and SMS (Text.lk) configuration plus the
    // per-event on/off matrix. Holds provider credentials, so it is a
    // management surface rather than a cashier one.
    manageNotifications: 'settings:notifications',
    viewAuditLog: 'settings:view_audit_log',
    // M29-03 (OBS-41): the customer-facing website CMS is owner/manager work.
    // Key follows the two-segment `settings:<noun>` convention of every
    // sibling manage* key. Adding it to the registry is enough to grant it to
    // OWNER (spread of ALL_PERMISSIONS) and MANAGER (not in managerExcluded),
    // while CASHIER's explicit list omits it — the same derivation W3 used
    // for BROADCAST.send, so no role array is hand-edited here.
    manageWebsite: 'settings:website',
    // XC-03 (member docs M07-01 / M33): outgoing webhook endpoints. The gateway
    // previously used three different role checks for one surface —
    // `DENIED_ROLES` on the page (which let DISPATCH_STAFF through), an
    // `ALLOWED_ROLES` set on the deliveries read, and a bare
    // `role !== 'OWNER'` on write. One key expresses the gradient with no role
    // arrays: OWNER and MANAGER hold both (management reporting), while
    // CASHIER / STOCK_CLERK / DISPATCH_STAFF / FACTORY_MANAGER hold neither.
    viewWebhookEndpoints: 'settings:webhooks:view',
    manageWebhookEndpoints: 'settings:webhooks:manage',
  },
  PROMOTION: {
    createPromotion: 'promotion:create',
    editPromotion: 'promotion:edit',
    deletePromotion: 'promotion:delete',
    publishPromotion: 'promotion:publish',
  },
  EXPENSE: {
    createExpense: 'expense:create',
    approveExpense: 'expense:approve',
    viewExpense: 'expense:view',
  },
  PETTY_CASH: {
    viewPettyCash: 'petty_cash:view',
    managePettyCash: 'petty_cash:manage',
    // Owner-only fund identity/threshold controls (name, low-balance limit).
    manageFundSettings: 'petty_cash:settings:manage',
  },
  // Ledger-backed money containers (cash drawer, banks, gateways, couriers).
  // `view` is broad so a cashier can pick a destination account; `transfer`,
  // `deposit` and `close` move or retire money and stay with OWNER/MANAGER.
  PAYMENT_ACCOUNT: {
    viewPaymentAccount: 'payment_account:view',
    managePaymentAccount: 'payment_account:manage',
    transferFunds: 'payment_account:transfer',
    depositFunds: 'payment_account:deposit',
    closePaymentAccount: 'payment_account:close',
    settlePurchaseOrder: 'payment_account:po_settle',
  },
  BILLING: {
    viewBilling: 'billing:view',
    manageBilling: 'billing:manage',
  },
  APPOINTMENT: {
    viewAppointment: 'appointment:view',
    createAppointment: 'appointment:create',
    editAppointment: 'appointment:edit',
    cancelAppointment: 'appointment:cancel',
    checkInAppointment: 'appointment:checkin',
    manageServices: 'appointment:services:manage',
    manageSchedule: 'appointment:schedule:manage',
    manageSettings: 'appointment:settings:manage',
  },
  DELIVERY: {
    viewDelivery: 'delivery:view',
    createDelivery: 'delivery:create',
    dispatchDelivery: 'delivery:dispatch',
    editDelivery: 'delivery:edit',
    cancelDelivery: 'delivery:cancel',
    trackDelivery: 'delivery:track',
    manageRateCard: 'delivery:ratecard:manage',
    manageCourierSettings: 'delivery:courier:manage',
    manageLabelTemplate: 'delivery:label:manage',
    viewReconciliation: 'delivery:recon:view',
    importRemittance: 'delivery:recon:import',
    managePackaging: 'delivery:packaging:manage',
    dispatchPackaging: 'delivery:packaging:dispatch',
    manageRecovery: 'delivery:recovery:manage',
  },
  RAW_MATERIAL: {
    viewRawMaterial: 'raw_material:view',
    createRawMaterial: 'raw_material:create',
    editRawMaterial: 'raw_material:edit',
    adjustRawMaterialStock: 'raw_material:stock:adjust',
    deleteRawMaterial: 'raw_material:delete',
  },
  FACTORY: {
    viewFactoryDashboard: 'factory:dashboard:view',
  },
  BOM: {
    viewBom: 'bom:view',
    createBom: 'bom:create',
    editBom: 'bom:edit',
    deleteBom: 'bom:delete',
    produceGoods: 'bom:produce',
    viewProductionLog: 'bom:production:view',
  },
  RAW_MATERIAL_ALERT: {
    viewRawMaterialAlerts: 'raw_material:alerts:view',
    manageRawMaterialAlerts: 'raw_material:alerts:manage',
  },
  BATCH: {
    viewBatch: 'batch:view',
    viewBatchStats: 'batch:stats:view',
    viewBatchAlerts: 'batch:alerts:view',
  },
} as const;

type PermissionGroups = typeof PERMISSIONS;
type NestedPermissionValues<T> = T extends Record<string, infer Group>
  ? Group extends Record<string, infer Permission>
    ? Permission
    : never
  : never;

export type PermissionKey = NestedPermissionValues<PermissionGroups>;

export const ALL_PERMISSIONS: PermissionKey[] = Array.from(
  new Set(
    Object.values(PERMISSIONS).flatMap((group) =>
      Object.values(group) as PermissionKey[],
    ),
  ),
);

const managerExcluded = new Set<PermissionKey>([
  PERMISSIONS.PRODUCT.archiveProduct,
  PERMISSIONS.CUSTOMER.deleteCustomer,
  PERMISSIONS.PRODUCT.deleteProduct,
  PERMISSIONS.SETTINGS.manageSettings,
  PERMISSIONS.SETTINGS.manageUsers,
  // ARGUS #468: tax rates are owner-only (VAT/SSCL drive every sale). Removing
  // it from the MANAGER defaults hides the hub/nav entry; the API additionally
  // checks the role so a per-user override cannot bypass the policy.
  PERMISSIONS.SETTINGS.manageTax,
  PERMISSIONS.SUPPLIER.approvePurchaseOrder,
  PERMISSIONS.PROMOTION.deletePromotion,
  PERMISSIONS.BILLING.manageBilling,
  PERMISSIONS.DELIVERY.manageCourierSettings,
  PERMISSIONS.DELIVERY.importRemittance,
  PERMISSIONS.DELIVERY.manageRateCard,
  PERMISSIONS.REPORT.viewZeroValueReport,
  PERMISSIONS.PETTY_CASH.manageFundSettings,
  // ARGUS #367: commission payouts leave a payment account; an owner must
  // approve who can do that, so managers do not get it by default.
  PERMISSIONS.PAYROLL.payCommission,
]);

export type AssignableRole = Exclude<UserRole, 'SUPER_ADMIN'>;

/**
 * ARGUS #464 - explicit deny/revoke marker for `User.permissions`.
 *
 * The model was additive-only: a role default was unconditional, so taking one
 * capability away from a single manager meant changing their whole role. A
 * stored entry prefixed with `!` now means "revoke this role default for this
 * user" (e.g. `!staff:manage`). No schema change is needed because
 * `User.permissions` is already a `String[]`; only the resolver, validator and
 * editor had to learn the prefix.
 */
export const PERMISSION_DENY_PREFIX = '!';

export function isDeniedPermissionEntry(entry: string): boolean {
  return entry.startsWith(PERMISSION_DENY_PREFIX);
}

/** Strip the deny marker: `!sale:void` -> `sale:void`. */
export function permissionKeyFromEntry(entry: string): string {
  return isDeniedPermissionEntry(entry)
    ? entry.slice(PERMISSION_DENY_PREFIX.length)
    : entry;
}

/**
 * M03-01 (BUG-3) — SINGLE SOURCE OF TRUTH for roles an operator may be
 * assigned. This tuple and ROLE_PERMISSIONS' keys are tied together by the
 * `Record<AssignableRole, …>` type, so a role cannot exist in one list and be
 * missing from the other. SUPER_ADMIN is excluded on purpose: the platform
 * role is never assignable through the tenant staff API (the escalation
 * guard is a passing QA contract — tests/03 8.7/8.8). The staff validator and
 * both role dropdowns (staff page + settings editor) all consume this, which
 * makes a UI↔API enum disagreement structurally impossible.
 */
export const ASSIGNABLE_ROLES: AssignableRole[] = [
  'OWNER',
  'MANAGER',
  'CASHIER',
  'STOCK_CLERK',
  'DISPATCH_STAFF',
  'FACTORY_MANAGER',
];

/**
 * Human label for a role enum value (ARGUS #1282): `STOCK_CLERK` →
 * `Stock Clerk`. The roster and editor printed the raw uppercase identifier,
 * so every role surface now renders this instead.
 */
const ROLE_LABELS: Record<string, string> = {
  OWNER: 'Owner',
  MANAGER: 'Manager',
  CASHIER: 'Cashier',
  STOCK_CLERK: 'Stock Clerk',
  DISPATCH_STAFF: 'Dispatch Staff',
  FACTORY_MANAGER: 'Factory Manager',
  SUPER_ADMIN: 'Super Admin',
};

export function roleLabel(role: string | null | undefined): string {
  if (!role) return 'Unknown';
  const known = ROLE_LABELS[role];
  if (known) return known;
  return role
    .replace(/[_-]+/g, ' ')
    .toLowerCase()
    .replace(/\b\w/g, (letter) => letter.toUpperCase());
}

export const ROLE_PERMISSIONS: Record<AssignableRole, PermissionKey[]> = {
  OWNER: [...ALL_PERMISSIONS],
  MANAGER: ALL_PERMISSIONS.filter((permission) => !managerExcluded.has(permission)),
  CASHIER: [
    PERMISSIONS.SALE.createSale,
    PERMISSIONS.SALE.viewSale,
    PERMISSIONS.DISCOUNT.applyDiscount,
    PERMISSIONS.PRODUCT.viewProduct,
    PERMISSIONS.CUSTOMER.viewCustomer,
    PERMISSIONS.CUSTOMER.createCustomer,
    PERMISSIONS.STAFF.openShift,
    PERMISSIONS.STAFF.closeShift,
    PERMISSIONS.APPOINTMENT.viewAppointment,
    PERMISSIONS.APPOINTMENT.createAppointment,
    PERMISSIONS.APPOINTMENT.checkInAppointment,
    // Cashiers pick which account a POS payment lands in (default: Cash), but
    // cannot create, transfer from, deposit into, or close accounts.
    PERMISSIONS.PAYMENT_ACCOUNT.viewPaymentAccount,
  ],
  STOCK_CLERK: [
    PERMISSIONS.PRODUCT.viewProduct,
    PERMISSIONS.STOCK.viewStock,
    PERMISSIONS.STOCK.adjustStock,
    PERMISSIONS.STOCK.conductStockTake,
    PERMISSIONS.PRODUCT.viewCostPrice,
    PERMISSIONS.SUPPLIER.createPurchaseOrder,
    PERMISSIONS.SUPPLIER.receivePurchaseOrder,
    PERMISSIONS.SUPPLIER.viewSupplier,
    PERMISSIONS.BATCH.viewBatch,
    PERMISSIONS.BATCH.viewBatchStats,
    PERMISSIONS.PAYMENT_ACCOUNT.viewPaymentAccount,
  ],
  DISPATCH_STAFF: [
    PERMISSIONS.DELIVERY.viewDelivery,
    PERMISSIONS.DELIVERY.createDelivery,
    PERMISSIONS.DELIVERY.dispatchDelivery,
    PERMISSIONS.DELIVERY.editDelivery,
    PERMISSIONS.DELIVERY.cancelDelivery,
    PERMISSIONS.DELIVERY.trackDelivery,
    PERMISSIONS.DELIVERY.managePackaging,
    PERMISSIONS.DELIVERY.dispatchPackaging,
    PERMISSIONS.DELIVERY.manageRecovery,
    PERMISSIONS.REPORT.viewRecoveryReport,
  ],
  FACTORY_MANAGER: [
    PERMISSIONS.RAW_MATERIAL.viewRawMaterial,
    PERMISSIONS.RAW_MATERIAL.createRawMaterial,
    PERMISSIONS.RAW_MATERIAL.editRawMaterial,
    PERMISSIONS.RAW_MATERIAL.adjustRawMaterialStock,
    PERMISSIONS.RAW_MATERIAL.deleteRawMaterial,
    PERMISSIONS.FACTORY.viewFactoryDashboard,
    PERMISSIONS.BOM.viewBom,
    PERMISSIONS.BOM.createBom,
    PERMISSIONS.BOM.editBom,
    PERMISSIONS.BOM.deleteBom,
    PERMISSIONS.BOM.produceGoods,
    PERMISSIONS.BOM.viewProductionLog,
    PERMISSIONS.RAW_MATERIAL_ALERT.viewRawMaterialAlerts,
    PERMISSIONS.PRODUCT.viewProduct,
    PERMISSIONS.BATCH.viewBatch,
    PERMISSIONS.BATCH.viewBatchStats,
    PERMISSIONS.BATCH.viewBatchAlerts,
  ],
};

/**
 * Resolve the effective permission set for a user: role defaults from the
 * matrix plus any explicitly assigned overrides (deduplicated). SUPER_ADMIN
 * gets the full store set (platform controls live in /api/admin/*).
 */
export function getEffectivePermissions(
  role: UserRole | undefined,
  assignedPermissions: unknown,
  basePermissionsOverride?: readonly string[],
): string[] {
  // SUPER_ADMIN acting within a store (tenant) context receives full store
  // access — equivalent to the OWNER permission set. Platform-level controls
  // remain enforced separately in the /api/admin/* routes.
  if (role === 'SUPER_ADMIN') {
    return [...ALL_PERMISSIONS];
  }

  const normalized = Array.isArray(assignedPermissions)
    ? assignedPermissions.filter(
        (permission): permission is string => typeof permission === 'string',
      )
    : [];

  // ARGUS #464: `!key` entries revoke a role default for this user. Denies are
  // resolved here - the same function every session, page guard, API guard and
  // hook calls - so a revoked capability is gone server-side, not just hidden.
  const denied = new Set(
    normalized
      .filter(isDeniedPermissionEntry)
      .map((entry) => permissionKeyFromEntry(entry)),
  );
  const granted = normalized.filter((entry) => !isDeniedPermissionEntry(entry));

  if (!role) {
    return granted.filter((permission) => !denied.has(permission));
  }

  const roleDefaults = basePermissionsOverride
    ? [...basePermissionsOverride]
    : (ROLE_PERMISSIONS[role] ?? []);

  const effective =
    granted.length === 0 ? [...roleDefaults] : Array.from(new Set([...roleDefaults, ...granted]));

  return effective.filter((permission) => !denied.has(permission));
}
