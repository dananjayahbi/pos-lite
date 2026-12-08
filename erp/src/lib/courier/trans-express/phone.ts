/**
 * Trans Express expects Sri Lankan phone numbers in local form ("0771234567").
 *
 * The provider-agnostic mapper normalizes numbers to E.164 ("+94771234567"),
 * which the courier rejects with "Primary phone number format is invalid"
 * (HTTP 422). Convert back to the carrier's expected form at the wire boundary.
 *
 * Values that are already local (or that cannot be recognized) are returned
 * unchanged so an unusual-but-valid number is never silently mangled.
 */
export function toTransExpressPhone(phone: string | null | undefined): string | null | undefined {
  if (!phone) return phone;
  const compact = phone.replace(/[\s\-()]/g, '');

  // +94XXXXXXXXX → 0XXXXXXXXX
  if (compact.startsWith('+94')) {
    const rest = compact.slice(3).replace(/\D/g, '');
    return rest ? `0${rest}` : phone;
  }

  // 0094XXXXXXXXX → 0XXXXXXXXX
  if (compact.startsWith('0094')) {
    const rest = compact.slice(4).replace(/\D/g, '');
    return rest ? `0${rest}` : phone;
  }

  // 94XXXXXXXXX (11 digits) → 0XXXXXXXXX
  const digits = compact.replace(/\D/g, '');
  if (compact.startsWith('94') && digits.length === 11) {
    return `0${digits.slice(2)}`;
  }

  return phone;
}
