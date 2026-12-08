/**
 * Encryption seam for outbound-provider credentials stored in
 * `Tenant.settings.notifications`.
 *
 * The API keys for Resend and Text.lk are secrets: storing them as plaintext in
 * the settings JSON would expose them to every code path that reads (or logs)
 * tenant settings. Values are therefore encrypted with AES-256-GCM and a
 * versioned prefix, mirroring the courier credential seam so both surfaces use
 * the same key-derivation contract.
 *
 * Format: `enc:v1:<iv b64url>.<tag b64url>.<ciphertext b64url>`.
 *
 * Key material: `NOTIFICATION_CREDENTIALS_KEY` when set, otherwise
 * `AUTH_SECRET` / `NEXTAUTH_SECRET`. A dedicated key is recommended; rotating
 * AUTH_SECRET invalidates previously saved notification keys and the settings
 * page then asks for the key again.
 *
 * Fail closed: a new secret is never written in clear text when no key material
 * is configured.
 */

import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';

const PREFIX = 'enc:v1:';
const ALGORITHM = 'aes-256-gcm';
const IV_BYTES = 12;

export class NotificationSecretError extends Error {
  readonly code: 'ENCRYPTION_KEY_MISSING' | 'MALFORMED_CIPHERTEXT' | 'DECRYPT_FAILED';

  constructor(
    code: 'ENCRYPTION_KEY_MISSING' | 'MALFORMED_CIPHERTEXT' | 'DECRYPT_FAILED',
    message: string,
  ) {
    super(message);
    this.name = 'NotificationSecretError';
    this.code = code;
  }
}

function keyMaterial(): string | null {
  for (const candidate of [
    process.env.NOTIFICATION_CREDENTIALS_KEY,
    process.env.AUTH_SECRET,
    process.env.NEXTAUTH_SECRET,
  ]) {
    if (candidate && candidate.trim() !== '') return candidate;
  }
  return null;
}

export function isNotificationSecretKeyConfigured(): boolean {
  return keyMaterial() !== null;
}

function encryptionKey(): Buffer {
  const material = keyMaterial();
  if (!material) {
    throw new NotificationSecretError(
      'ENCRYPTION_KEY_MISSING',
      'Notification credential encryption is not configured (set NOTIFICATION_CREDENTIALS_KEY or AUTH_SECRET)',
    );
  }
  // Domain-separated derivation so the raw env secret is never used as the AES
  // key directly and notification ciphertext cannot be confused with courier
  // ciphertext.
  return createHash('sha256')
    .update(`argus:notification-credentials:v1:${material}`)
    .digest();
}

export function isEncryptedNotificationSecret(value: string | null | undefined): boolean {
  return typeof value === 'string' && value.startsWith(PREFIX);
}

/** Encrypt one secret for storage. Never falls back to plaintext. */
export function encryptNotificationSecret(plaintext: string): string {
  if (isEncryptedNotificationSecret(plaintext)) return plaintext;

  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv(ALGORITHM, encryptionKey(), iv);
  const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();

  return `${PREFIX}${iv.toString('base64url')}.${tag.toString('base64url')}.${ciphertext.toString('base64url')}`;
}

/**
 * Decrypt a stored secret. Legacy plaintext is returned unchanged so a value
 * saved before this seam existed keeps working; a broken ciphertext throws so
 * it is never handed to a provider as a credential.
 */
export function decryptNotificationSecret(value: string): string {
  if (!isEncryptedNotificationSecret(value)) return value;

  const parts = value.slice(PREFIX.length).split('.');
  if (parts.length !== 3) {
    throw new NotificationSecretError(
      'MALFORMED_CIPHERTEXT',
      'Saved notification credential is malformed',
    );
  }

  try {
    const [ivPart, tagPart, ciphertextPart] = parts as [string, string, string];
    const decipher = createDecipheriv(
      ALGORITHM,
      encryptionKey(),
      Buffer.from(ivPart, 'base64url'),
    );
    decipher.setAuthTag(Buffer.from(tagPart, 'base64url'));
    return Buffer.concat([
      decipher.update(Buffer.from(ciphertextPart, 'base64url')),
      decipher.final(),
    ]).toString('utf8');
  } catch (error) {
    if (error instanceof NotificationSecretError) throw error;
    throw new NotificationSecretError(
      'DECRYPT_FAILED',
      'Saved notification credential could not be decrypted',
    );
  }
}
