/**
 * Read-only database failures that are safe to retry for delivery snapshots.
 *
 * A courier dispatch commits before its API response is built. If the follow-up
 * delivery read hits one of these transient errors, reporting the mutation as
 * failed makes staff retry an already-dispatched parcel. Reads retry once;
 * dispatch itself returns the committed result without another read.
 */
export function isTransientDeliveryReadError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const code = (error as { code?: unknown }).code;
  // P1008 operation timeout, P1017 server closed the connection,
  // P2024 timed out acquiring a connection from the pool.
  return code === 'P1008' || code === 'P1017' || code === 'P2024';
}

/** One short pause before the single read retry; keeps tests deterministic. */
export const DELIVERY_READ_RETRY_DELAY_MS = 150;

/**
 * Run a read-only delivery query with at most one retry after a transient
 * connection/timeout error. Business errors and validation failures propagate
 * immediately without a second query.
 */
export async function withDeliveryReadRetry<T>(
  read: () => Promise<T>,
  delayMs: number = DELIVERY_READ_RETRY_DELAY_MS,
): Promise<T> {
  try {
    return await read();
  } catch (error) {
    if (!isTransientDeliveryReadError(error)) throw error;
    if (delayMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
    return read();
  }
}
