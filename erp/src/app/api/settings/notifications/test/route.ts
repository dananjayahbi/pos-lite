import { NextRequest, NextResponse } from 'next/server';
import { auth } from '@/lib/auth';
import { requirePermissionResponse } from '@/lib/api/permission-guard';
import { PERMISSIONS } from '@/lib/constants/permissions';
import {
  sendTestNotificationEmail,
  sendTestNotificationSms,
} from '@/lib/notifications/customer-notifications.service';
import { normalizeTextLkRecipient } from '@/lib/notifications/textlk';
import { NotificationTestSendSchema } from '@/lib/validators/notification-settings.validators';

/**
 * POST /api/settings/notifications/test
 *
 * Sends a one-off test through the tenant's SAVED provider configuration. The
 * request body only carries the channel and recipient - never a key - so the
 * endpoint cannot be used to exfiltrate or probe arbitrary credentials.
 */
export async function POST(request: NextRequest) {
  try {
    const session = await auth();
    if (!session?.user) {
      return NextResponse.json(
        { success: false, error: { code: 'UNAUTHORIZED', message: 'Authentication required' } },
        { status: 401 },
      );
    }

    const forbidden = requirePermissionResponse(
      session.user,
      PERMISSIONS.SETTINGS.manageNotifications,
    );
    if (forbidden) return forbidden;

    const tenantId = session.user.tenantId;
    if (!tenantId) {
      return NextResponse.json(
        { success: false, error: { code: 'UNAUTHORIZED', message: 'No tenant associated' } },
        { status: 401 },
      );
    }

    const body: unknown = await request.json();
    const parsed = NotificationTestSendSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        {
          success: false,
          error: {
            code: 'VALIDATION_ERROR',
            message: parsed.error.issues[0]?.message ?? 'Invalid input',
          },
        },
        { status: 400 },
      );
    }

    const { channel, recipient } = parsed.data;

    if (channel === 'sms' && !normalizeTextLkRecipient(recipient)) {
      return NextResponse.json(
        {
          success: false,
          error: {
            code: 'INVALID_RECIPIENT',
            message: 'Enter a valid mobile number (e.g. 0771234567 or 94771234567).',
          },
        },
        { status: 400 },
      );
    }

    const result =
      channel === 'email'
        ? await sendTestNotificationEmail(tenantId, recipient)
        : await sendTestNotificationSms(tenantId, recipient);

    if (!result.delivered) {
      return NextResponse.json(
        {
          success: false,
          error: {
            code: channel === 'email' ? 'EMAIL_SEND_FAILED' : 'SMS_SEND_FAILED',
            message: result.error ?? 'The test message could not be delivered.',
          },
        },
        { status: 502 },
      );
    }

    return NextResponse.json({ success: true, data: { delivered: true } });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Failed to send test message';
    return NextResponse.json(
      { success: false, error: { code: 'INTERNAL_ERROR', message } },
      { status: 500 },
    );
  }
}
