import { NextRequest, NextResponse } from 'next/server';
import type { Prisma } from '@/generated/prisma/client';
import { auth } from '@/lib/auth';
import { requirePermissionResponse } from '@/lib/api/permission-guard';
import { PERMISSIONS } from '@/lib/constants/permissions';
import { prisma } from '@/lib/prisma';
import { writeAuditLog, AUDIT_ACTIONS } from '@/lib/services/audit.service';
import {
  buildNotificationSettingsView,
  parseNotificationSettings,
  type NotificationEventKey,
  type OutboundNotificationSettings,
} from '@/lib/notifications/outbound-settings.core';
import {
  encryptNotificationSecret,
  NotificationSecretError,
} from '@/lib/notifications/secrets.core';
import { NotificationSettingsPatchSchema } from '@/lib/validators/notification-settings.validators';

/** Environment-provided credentials, reported to the UI without exposing keys. */
function envProviderStatus() {
  return {
    emailApiKeyConfigured: Boolean(process.env.RESEND_API_KEY),
    smsApiKeyConfigured: Boolean(process.env.TEXTLK_API_KEY || process.env.SMS_API_KEY),
  };
}

function settingsBlob(raw: unknown): Record<string, unknown> {
  return typeof raw === 'object' && raw !== null
    ? (raw as Record<string, unknown>)
    : {};
}

export async function GET() {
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

    const tenant = await prisma.tenant.findUniqueOrThrow({
      where: { id: tenantId },
      select: { name: true, settings: true },
    });

    const settings = parseNotificationSettings(settingsBlob(tenant.settings).notifications);

    return NextResponse.json({
      success: true,
      data: buildNotificationSettingsView(settings, envProviderStatus()),
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Failed to load notification settings';
    return NextResponse.json(
      { success: false, error: { code: 'INTERNAL_ERROR', message } },
      { status: 500 },
    );
  }
}

export async function PATCH(request: NextRequest) {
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
    const parsed = NotificationSettingsPatchSchema.safeParse(body);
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

    const tenant = await prisma.tenant.findUniqueOrThrow({
      where: { id: tenantId },
      select: { settings: true },
    });

    const currentSettings = settingsBlob(tenant.settings);
    const current = parseNotificationSettings(currentSettings.notifications);
    const patch = parsed.data;

    const next: OutboundNotificationSettings = {
      email: {
        ...current.email,
        ...(patch.email?.enabled !== undefined ? { enabled: patch.email.enabled } : {}),
        ...(patch.email?.fromName !== undefined ? { fromName: patch.email.fromName } : {}),
        ...(patch.email?.fromAddress !== undefined
          ? { fromAddress: patch.email.fromAddress }
          : {}),
        ...(patch.email?.replyTo !== undefined ? { replyTo: patch.email.replyTo } : {}),
      },
      sms: {
        ...current.sms,
        ...(patch.sms?.enabled !== undefined ? { enabled: patch.sms.enabled } : {}),
        ...(patch.sms?.senderId !== undefined ? { senderId: patch.sms.senderId } : {}),
      },
      events: { ...current.events },
    };

    // Secrets are only re-written when the caller actually supplied the field.
    // An empty string clears the saved key; omitted keeps the existing one.
    if (patch.email?.apiKey !== undefined) {
      next.email.apiKey = patch.email.apiKey
        ? encryptNotificationSecret(patch.email.apiKey)
        : '';
    }
    if (patch.sms?.apiKey !== undefined) {
      next.sms.apiKey = patch.sms.apiKey
        ? encryptNotificationSecret(patch.sms.apiKey)
        : '';
    }

    for (const [eventKey, toggle] of Object.entries(patch.events ?? {})) {
      if (!toggle) continue;
      const key = eventKey as NotificationEventKey;
      next.events[key] = {
        email: toggle.email ?? current.events[key].email,
        sms: toggle.sms ?? current.events[key].sms,
      };
    }

    await prisma.tenant.update({
      where: { id: tenantId },
      data: {
        settings: {
          ...currentSettings,
          notifications: next,
        } as unknown as Prisma.InputJsonValue,
      },
    });

    // Never write provider secrets into the immutable audit trail.
    const auditable = (value: OutboundNotificationSettings) => ({
      email: {
        enabled: value.email.enabled,
        fromName: value.email.fromName,
        fromAddress: value.email.fromAddress,
        replyTo: value.email.replyTo,
        apiKeyConfigured: Boolean(value.email.apiKey),
      },
      sms: {
        enabled: value.sms.enabled,
        senderId: value.sms.senderId,
        apiKeyConfigured: Boolean(value.sms.apiKey),
      },
      events: value.events,
    });

    await writeAuditLog({
      tenantId,
      actorId: session.user.id,
      actorRole: session.user.role,
      entityType: 'TenantSettings',
      entityId: tenantId,
      action: AUDIT_ACTIONS.SETTINGS_CHANGED,
      before: auditable(current) as unknown as Prisma.InputJsonValue,
      after: auditable(next) as unknown as Prisma.InputJsonValue,
    });

    return NextResponse.json({
      success: true,
      data: buildNotificationSettingsView(next, envProviderStatus()),
    });
  } catch (error) {
    if (error instanceof NotificationSecretError) {
      return NextResponse.json(
        {
          success: false,
          error: {
            code: error.code,
            message:
              'Notification credentials cannot be encrypted on this server. Set NOTIFICATION_CREDENTIALS_KEY or AUTH_SECRET.',
          },
        },
        { status: 500 },
      );
    }

    const message = error instanceof Error ? error.message : 'Failed to save notification settings';
    return NextResponse.json(
      { success: false, error: { code: 'INTERNAL_ERROR', message } },
      { status: 500 },
    );
  }
}
