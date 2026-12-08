import { redirect } from 'next/navigation';
import { auth } from '@/lib/auth';
import { denialRouteFor } from '@/lib/auth/page-guards';
import { hasPermission } from '@/lib/utils/permissions';
import { PERMISSIONS } from '@/lib/constants/permissions';
import { prisma } from '@/lib/prisma';
import {
  buildNotificationSettingsView,
  parseNotificationSettings,
} from '@/lib/notifications/outbound-settings.core';
import NotificationSettingsForm from '@/components/settings/NotificationSettingsForm';

export const metadata = {
  title: 'Email & SMS Notifications | RuhunuWedagedara',
};

export default async function NotificationSettingsPage() {
  const session = await auth();
  if (!session?.user?.tenantId) redirect(denialRouteFor(session?.user));
  if (!hasPermission(session.user, PERMISSIONS.SETTINGS.manageNotifications)) {
    redirect('/dashboard');
  }

  const tenant = await prisma.tenant.findUniqueOrThrow({
    where: { id: session.user.tenantId },
    select: { name: true, settings: true },
  });

  const settings = parseNotificationSettings(
    (tenant.settings as { notifications?: unknown } | null)?.notifications,
  );
  const view = buildNotificationSettingsView(settings, {
    emailApiKeyConfigured: Boolean(process.env.RESEND_API_KEY),
    smsApiKeyConfigured: Boolean(process.env.TEXTLK_API_KEY || process.env.SMS_API_KEY),
  });

  return (
    <div className="mx-auto w-full max-w-4xl space-y-6 p-6">
      <div>
        <h1 className="font-display text-espresso text-2xl font-bold">Email &amp; SMS notifications</h1>
        <p className="text-sand-ink mt-1 text-sm">
          Connect your transactional providers and choose which customer events send an email, an
          SMS, or both. Delivery updates default to email only; order confirmations and completed
          orders can also send an SMS.
        </p>
      </div>
      <NotificationSettingsForm initialView={view} storeName={tenant.name} />
    </div>
  );
}
