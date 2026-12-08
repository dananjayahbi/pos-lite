import "server-only";

import type {
  CourierEnv,
  DeliveryStatus,
  ShipmentStatus,
} from "@/generated/prisma/client";

/**
 * Trans Express API configuration.
 * Base URLs are resolved from the per-tenant CourierAccount.env as authoritative,
 * with these values as defaults / platform-level overrides.
 */
export const TRANSEXPRESS_BASE_URLS: Record<CourierEnv, string> = {
  STAGING:
    process.env.TRANSEXPRESS_BASE_URL_STAGING ?? "https://v1-cod-staging.transex.parallaxtec.dev/api",
  PRODUCTION: process.env.TRANSEXPRESS_BASE_URL_PROD ?? "https://portal.transexpress.lk/api",
};

/** Request timeouts (ms) per operation type. */
export const TRANSEXPRESS_TIMEOUTS = {
  login: 15_000,
  upload: 15_000,
  tracking: 10_000,
  locations: 15_000,
} as const;

/** Retry policy for transient failures (network / 5xx / rate-limit). */
export const TRANSEXPRESS_RETRY = {
  maxAttempts: 3,
  backoffMs: [1_000, 3_000, 9_000],
} as const;

/**
 * Trans Express status string → normalized ShipmentStatus + derived DeliveryStatus.
 * Unknown statuses default to PROCESSING / IN_TRANSIT rather than erroring.
 */
export const TRANSEXPRESS_STATUS_MAP: Record<
  string,
  { shipment: ShipmentStatus; delivery: DeliveryStatus }
> = {
  submitted: { shipment: "SUBMITTED", delivery: "PENDING_DISPATCH" },
  placed: { shipment: "SUBMITTED", delivery: "PENDING_DISPATCH" },
  processing: { shipment: "PROCESSING", delivery: "IN_TRANSIT" },
  pendingpickup: { shipment: "PROCESSING", delivery: "PENDING_PICKUP" },
  pickup: { shipment: "PROCESSING", delivery: "PENDING_PICKUP" },
  intransit: { shipment: "IN_TRANSIT", delivery: "IN_TRANSIT" },
  transit: { shipment: "IN_TRANSIT", delivery: "IN_TRANSIT" },
  // Live carrier history names (observed via POST /tracking on production).
  receivedatshuttle: { shipment: "IN_TRANSIT", delivery: "IN_TRANSIT" },
  collectedatsortingcenter: { shipment: "IN_TRANSIT", delivery: "IN_TRANSIT" },
  dispatchedtodestination: { shipment: "IN_TRANSIT", delivery: "IN_TRANSIT" },
  receivedatdestination: { shipment: "IN_TRANSIT", delivery: "IN_TRANSIT" },
  collectedfromwarehouse: { shipment: "PICKED_UP", delivery: "IN_TRANSIT" },
  pickedup: { shipment: "PICKED_UP", delivery: "IN_TRANSIT" },
  outfordelivery: { shipment: "OUT_FOR_DELIVERY", delivery: "OUT_FOR_DELIVERY" },
  delivered: { shipment: "DELIVERED", delivery: "DELIVERED" },
  failed: { shipment: "FAILED", delivery: "FAILED" },
  deliveryfailed: { shipment: "FAILED", delivery: "FAILED" },
  cancelled: { shipment: "CANCELED", delivery: "CANCELED" },
  canceled: { shipment: "CANCELED", delivery: "CANCELED" },
  returned: { shipment: "RETURNED", delivery: "RETURNED" },
  returnedtobranch: { shipment: "RETURNED", delivery: "RETURNED" },
  // The portal reports a carrier return as "Returned to Client", then
  // "Received by Client" once the merchant collects it. Neither matched this
  // map before, so returned parcels stayed IN_TRANSIT forever and never
  // reached recovery or reversed their COD receivable.
  returnedtoclient: { shipment: "RETURNED", delivery: "RETURNED" },
  receivedbyclient: { shipment: "RETURNED", delivery: "RETURNED" },
};

/** Terminal shipment statuses — poller skips these. */
export const TERMINAL_SHIPMENT_STATUSES: ShipmentStatus[] = [
  "DELIVERED",
  "CANCELED",
  "RETURNED",
  // A failed attempt is final for this shipment; recovery creates a new one.
  "FAILED",
];

// Delivery status ordering is shared with the client-side Orders / Dispatch
// queue; it lives in a browser-safe module so importing it does not drag this
// `server-only` file into a client bundle. Re-exported here for server callers.
export {
  DELIVERY_STATUS_RANK,
  TERMINAL_DELIVERY_STATUSES,
  isDeliveryStatusAdvance,
} from './delivery-status';

/** Hold-buffer window before auto-dispatch/expiry (ms). */
export const HOLD_BUFFER_DURATION_MS = 45 * 60 * 1000; // 45 minutes

/** Default rate card values. */
export const DEFAULT_FREE_BASE_WEIGHT_KG = 1;

/** Polling throttle: minimum gap between checks for the same shipment (ms). */
export const MIN_TRACKING_INTERVAL_MS = 2 * 60 * 60 * 1000; // 2 hours

/** Max shipments to poll per cron run per tenant. */
export const TRACKING_BATCH_SIZE = 50;

export function resolveBaseUrl(env: CourierEnv): string {
  return TRANSEXPRESS_BASE_URLS[env];
}
