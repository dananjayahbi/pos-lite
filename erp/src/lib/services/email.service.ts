import { Resend } from 'resend';
import { warnProviderNotConfigured } from '@/lib/notifications/provider-status';

/**
 * Structured send outcome (M01-01 / INF-03 step 4): callers must be able to
 * distinguish "provider not configured" from "provider rejected the send"
 * without parsing logs. `delivered` is the only field most callers need.
 */
export interface EmailSendResult {
  delivered: boolean;
  /** 'provider-not-configured' | 'provider-error' when delivered === false */
  reason?: string;
}

export interface EmailAttachment {
  filename: string;
  /** Public URL the provider can fetch, or raw bytes. */
  path?: string;
  content?: Buffer;
  contentType?: string;
}

/**
 * Per-tenant provider override. When present it takes precedence over the
 * deployment's `RESEND_API_KEY` / `EMAIL_FROM_ADDRESS`, so a tenant can send
 * from its own verified domain without changing server configuration.
 */
export interface EmailProviderConfig {
  apiKey: string;
  /** Full From header, e.g. `Store <orders@example.com>`. */
  from: string;
  replyTo?: string | undefined;
}

export interface EmailSendOptions {
  /** Plain-text fallback shown by clients that block HTML. */
  text?: string;
  attachments?: EmailAttachment[];
  /** Tenant-level Resend credentials; omit to use the environment. */
  provider?: EmailProviderConfig;
}

function getResendClient(apiKeyOverride?: string): Resend | null {
  const apiKey = apiKeyOverride?.trim() || process.env.RESEND_API_KEY;
  if (!apiKey) {
    // M31-01: loud + throttled so an unconfigured deployment is visible in
    // logs/Sentry instead of only the per-send false return.
    warnProviderNotConfigured('email');
    return null;
  }

  return new Resend(apiKey);
}

export async function sendEmail(
  to: string,
  subject: string,
  html: string,
  options: EmailSendOptions = {},
): Promise<EmailSendResult> {
  try {
    const resend = getResendClient(options.provider?.apiKey);
    if (!resend) {
      return { delivered: false, reason: 'provider-not-configured' };
    }

    const fromAddress =
      options.provider?.from ||
      process.env.EMAIL_FROM_ADDRESS ||
      'noreply@ruhunuwedagedara.lk';

    const { error } = await resend.emails.send({
      from: fromAddress,
      to,
      subject,
      html,
      ...(options.provider?.replyTo ? { replyTo: options.provider.replyTo } : {}),
      ...(options.text ? { text: options.text } : {}),
      ...(options.attachments && options.attachments.length > 0
        ? {
            attachments: options.attachments.map((attachment) => ({
              filename: attachment.filename,
              ...(attachment.path ? { path: attachment.path } : {}),
              ...(attachment.content ? { content: attachment.content } : {}),
              ...(attachment.contentType ? { content_type: attachment.contentType } : {}),
            })),
          }
        : {}),
    });

    // Resend reports API rejections in the response body rather than throwing,
    // so checking `error` is the only way `delivered` stays truthful.
    if (error) {
      console.error('Failed to send email:', error);
      return { delivered: false, reason: 'provider-error' };
    }

    return { delivered: true };
  } catch (error) {
    console.error('Failed to send email:', error);
    return { delivered: false, reason: 'provider-error' };
  }
}

export async function sendPasswordResetEmail(
  to: string,
  resetUrl: string,
): Promise<EmailSendResult> {
  const html = `
    <div style="font-family: Inter, Arial, sans-serif; color: #1A1210; line-height: 1.5;">
      <h2 style="font-family: 'Playfair Display', Georgia, serif; color: #3A2D28; margin-bottom: 8px;">RuhunuWedagedara</h2>
      <p>You requested a password reset for your RuhunuWedagedara account.</p>
      <p>
        <a href="${resetUrl}" style="display:inline-block;padding:10px 16px;background:#3A2D28;color:#F1EDE6;text-decoration:none;border-radius:8px;">
          Reset password
        </a>
      </p>
      <p>This link expires in 1 hour.</p>
      <p>If you did not request this, you can safely ignore this email.</p>
    </div>
  `;

  return sendEmail(to, 'RuhunuWedagedara password reset', html);
}
