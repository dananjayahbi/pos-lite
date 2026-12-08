'use client';

import { useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import { toast } from 'sonner';
import {
  CheckCircle2,
  Info,
  KeyRound,
  Mail,
  MessageSquare,
  Send,
  ShieldCheck,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import {
  DEFAULT_NOTIFICATION_EVENTS,
  NOTIFICATION_EVENT_KEYS,
  NOTIFICATION_EVENT_META,
  type NotificationChannel,
  type NotificationEventSettings,
  type NotificationSettingsView,
} from '@/lib/notifications/outbound-settings.core';

type EmailForm = {
  enabled: boolean;
  fromName: string;
  fromAddress: string;
  replyTo: string;
};

type SmsForm = {
  enabled: boolean;
  senderId: string;
};

type Props = {
  initialView: NotificationSettingsView;
  storeName: string;
};

type PatchResponse = {
  success: boolean;
  data?: NotificationSettingsView;
  error?: { message?: string };
};

type TestResponse = {
  success: boolean;
  error?: { message?: string };
};

function emailForm(view: NotificationSettingsView): EmailForm {
  return {
    enabled: view.email.enabled,
    fromName: view.email.fromName,
    fromAddress: view.email.fromAddress,
    replyTo: view.email.replyTo,
  };
}

function smsForm(view: NotificationSettingsView): SmsForm {
  return {
    enabled: view.sms.enabled,
    senderId: view.sms.senderId,
  };
}

function cloneEvents(events: NotificationEventSettings): NotificationEventSettings {
  return Object.fromEntries(
    NOTIFICATION_EVENT_KEYS.map((key) => [key, { ...events[key] }]),
  ) as NotificationEventSettings;
}

export default function NotificationSettingsForm({ initialView, storeName }: Props) {
  const [saved, setSaved] = useState<NotificationSettingsView>(initialView);
  const [email, setEmail] = useState<EmailForm>(() => emailForm(initialView));
  const [sms, setSms] = useState<SmsForm>(() => smsForm(initialView));
  const [events, setEvents] = useState<NotificationEventSettings>(() =>
    cloneEvents(initialView.events),
  );

  // Secrets are write-only: the server never returns them, so the inputs always
  // start blank. An empty input means "keep the saved key".
  const [emailApiKey, setEmailApiKey] = useState('');
  const [smsApiKey, setSmsApiKey] = useState('');
  const [clearEmailKey, setClearEmailKey] = useState(false);
  const [clearSmsKey, setClearSmsKey] = useState(false);

  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState<NotificationChannel | null>(null);
  const [testEmail, setTestEmail] = useState('');
  const [testPhone, setTestPhone] = useState('');

  const savedComparable = useMemo(
    () =>
      JSON.stringify({
        email: emailForm(saved),
        sms: smsForm(saved),
        events: saved.events,
      }),
    [saved],
  );

  const isDirty =
    JSON.stringify({ email, sms, events }) !== savedComparable ||
    emailApiKey.trim() !== '' ||
    smsApiKey.trim() !== '' ||
    clearEmailKey ||
    clearSmsKey;

  const emailKeyAvailable =
    emailApiKey.trim() !== '' ||
    (!clearEmailKey && saved.email.apiKeyConfigured);
  const smsKeyAvailable =
    smsApiKey.trim() !== '' || (!clearSmsKey && saved.sms.apiKeyConfigured);
  const smsSenderAvailable = sms.senderId.trim() !== '';

  function updateEvent(key: keyof NotificationEventSettings, channel: NotificationChannel, value: boolean) {
    setEvents((previous) => ({
      ...previous,
      [key]: { ...previous[key], [channel]: value },
    }));
  }

  function resetEventsToRecommended() {
    setEvents(cloneEvents(DEFAULT_NOTIFICATION_EVENTS));
  }

  async function handleSave() {
    setSaving(true);
    try {
      const payload: Record<string, unknown> = {
        email: { ...email },
        sms: { ...sms },
        events,
      };

      if (emailApiKey.trim()) {
        (payload.email as Record<string, unknown>).apiKey = emailApiKey.trim();
      } else if (clearEmailKey) {
        (payload.email as Record<string, unknown>).apiKey = '';
      }

      if (smsApiKey.trim()) {
        (payload.sms as Record<string, unknown>).apiKey = smsApiKey.trim();
      } else if (clearSmsKey) {
        (payload.sms as Record<string, unknown>).apiKey = '';
      }

      const response = await fetch('/api/settings/notifications', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const json = (await response.json()) as PatchResponse;

      if (!response.ok || !json.success || !json.data) {
        toast.error(json.error?.message ?? 'Failed to save notification settings');
        return;
      }

      setSaved(json.data);
      setEmail(emailForm(json.data));
      setSms(smsForm(json.data));
      setEvents(cloneEvents(json.data.events));
      setEmailApiKey('');
      setSmsApiKey('');
      setClearEmailKey(false);
      setClearSmsKey(false);
      toast.success('Notification settings saved');
    } catch {
      toast.error('Network error - could not save notification settings');
    } finally {
      setSaving(false);
    }
  }

  async function handleTest(channel: NotificationChannel) {
    const recipient = channel === 'email' ? testEmail.trim() : testPhone.trim();
    if (!recipient) {
      toast.error(channel === 'email' ? 'Enter a test email address' : 'Enter a test phone number');
      return;
    }
    if (isDirty) {
      toast.error('Save your settings before sending a test message.');
      return;
    }

    setTesting(channel);
    try {
      const response = await fetch('/api/settings/notifications/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ channel, recipient }),
      });
      const json = (await response.json()) as TestResponse;

      if (!response.ok || !json.success) {
        toast.error(json.error?.message ?? 'The test message could not be sent');
        return;
      }

      toast.success(channel === 'email' ? 'Test email sent' : 'Test SMS sent');
    } catch {
      toast.error('Network error - could not send the test message');
    } finally {
      setTesting(null);
    }
  }

  return (
    <div className="space-y-6">
      {/* Email provider */}
      <Card className="border-mist">
        <CardHeader>
          <CardTitle className="font-display text-espresso flex items-center gap-2">
            <Mail className="text-terracotta h-5 w-5" aria-hidden="true" />
            Email · Resend
          </CardTitle>
          <CardDescription>
            Transactional email is delivered through Resend. Use an API key from a Resend account
            with your sending domain verified (the DNS records can live in Cloudflare).
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-6">
          <div className="border-mist bg-pearl/50 flex items-start justify-between gap-4 rounded-lg border p-4">
            <div className="space-y-1">
              <Label htmlFor="notify-email-enabled" className="text-espresso">
                Enable email notifications
              </Label>
              <p className="text-sand-ink text-sm">
                Master switch for all order and sale emails from this store.
              </p>
            </div>
            <Switch
              id="notify-email-enabled"
              checked={email.enabled}
              onCheckedChange={(checked) => setEmail((previous) => ({ ...previous, enabled: checked }))}
            />
          </div>

          <div className="grid gap-5 md:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="notify-email-from-name">From name</Label>
              <Input
                id="notify-email-from-name"
                value={email.fromName}
                onChange={(event) =>
                  setEmail((previous) => ({ ...previous, fromName: event.target.value }))
                }
                placeholder={storeName || 'Your store name'}
                maxLength={80}
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="notify-email-from-address">From address</Label>
              <Input
                id="notify-email-from-address"
                type="email"
                value={email.fromAddress}
                onChange={(event) =>
                  setEmail((previous) => ({ ...previous, fromAddress: event.target.value }))
                }
                placeholder="orders@yourdomain.com"
                maxLength={254}
              />
            </div>

            <div className="space-y-2 md:col-span-2">
              <Label htmlFor="notify-email-reply-to">Reply-to (optional)</Label>
              <Input
                id="notify-email-reply-to"
                type="email"
                value={email.replyTo}
                onChange={(event) =>
                  setEmail((previous) => ({ ...previous, replyTo: event.target.value }))
                }
                placeholder="support@yourdomain.com"
                maxLength={254}
              />
            </div>

            <div className="space-y-2 md:col-span-2">
              <Label htmlFor="notify-email-api-key">Resend API key</Label>
              <Input
                id="notify-email-api-key"
                type="password"
                autoComplete="off"
                value={emailApiKey}
                onChange={(event) => {
                  setEmailApiKey(event.target.value);
                  if (event.target.value) setClearEmailKey(false);
                }}
                placeholder={
                  saved.email.apiKeyConfigured
                    ? '•••••••• configured - leave blank to keep it'
                    : 're_...'
                }
                className="font-mono text-xs"
              />
              <ProviderKeyStatus
                label="Email key"
                source={saved.email.apiKeySource}
                configured={emailKeyAvailable}
                clearing={clearEmailKey}
                onClear={
                  saved.email.apiKeySource === 'settings'
                    ? () => {
                        setClearEmailKey(true);
                        setEmailApiKey('');
                      }
                    : undefined
                }
                onCancelClear={() => setClearEmailKey(false)}
              />
            </div>
          </div>

          <div className="border-mist space-y-3 rounded-lg border p-4">
            <p className="text-espresso flex items-center gap-2 text-sm font-medium">
              <Send className="text-terracotta h-4 w-4" aria-hidden="true" />
              Send a test email
            </p>
            <div className="flex flex-col gap-2 sm:flex-row">
              <Input
                type="email"
                value={testEmail}
                onChange={(event) => setTestEmail(event.target.value)}
                placeholder="you@example.com"
                maxLength={254}
                aria-label="Test email recipient"
              />
              <Button
                type="button"
                variant="outline"
                className="border-sand text-espresso shrink-0"
                disabled={testing !== null}
                onClick={() => void handleTest('email')}
              >
                {testing === 'email' ? 'Sending…' : 'Send test'}
              </Button>
            </div>
            <p className="text-mist-ink text-xs">
              Tests use your saved configuration, so save changes first.
            </p>
          </div>
        </CardContent>
      </Card>

      {/* SMS provider */}
      <Card className="border-mist">
        <CardHeader>
          <CardTitle className="font-display text-espresso flex items-center gap-2">
            <MessageSquare className="text-terracotta h-5 w-5" aria-hidden="true" />
            SMS · Text.lk
          </CardTitle>
          <CardDescription>
            Text.lk is a Sri Lankan SMS gateway. Copy the API token from its Developers page and
            use an approved sender ID (up to 11 characters).
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-6">
          <div className="border-mist bg-pearl/50 flex items-start justify-between gap-4 rounded-lg border p-4">
            <div className="space-y-1">
              <Label htmlFor="notify-sms-enabled" className="text-espresso">
                Enable SMS notifications
              </Label>
              <p className="text-sand-ink text-sm">
                Master switch for all SMS messages from this store.
              </p>
            </div>
            <Switch
              id="notify-sms-enabled"
              checked={sms.enabled}
              onCheckedChange={(checked) => setSms((previous) => ({ ...previous, enabled: checked }))}
            />
          </div>

          <div className="grid gap-5 md:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="notify-sms-sender-id">Sender ID</Label>
              <Input
                id="notify-sms-sender-id"
                value={sms.senderId}
                onChange={(event) =>
                  setSms((previous) => ({ ...previous, senderId: event.target.value }))
                }
                placeholder="RUHUNUWED"
                maxLength={11}
                className="font-mono text-xs uppercase"
              />
              <p className="text-mist-ink text-xs">{sms.senderId.length}/11 characters</p>
            </div>

            <div className="space-y-2">
              <Label htmlFor="notify-sms-api-key">Text.lk API token</Label>
              <Input
                id="notify-sms-api-key"
                type="password"
                autoComplete="off"
                value={smsApiKey}
                onChange={(event) => {
                  setSmsApiKey(event.target.value);
                  if (event.target.value) setClearSmsKey(false);
                }}
                placeholder={
                  saved.sms.apiKeyConfigured
                    ? '•••••••• configured - leave blank to keep it'
                    : 'Paste the token from Text.lk → Developers'
                }
                className="font-mono text-xs"
              />
            </div>
          </div>

          <ProviderKeyStatus
            label="SMS token"
            source={saved.sms.apiKeySource}
            configured={smsKeyAvailable}
            clearing={clearSmsKey}
            onClear={
              saved.sms.apiKeySource === 'settings'
                ? () => {
                    setClearSmsKey(true);
                    setSmsApiKey('');
                  }
                : undefined
            }
            onCancelClear={() => setClearSmsKey(false)}
          />

          <div className="border-mist space-y-3 rounded-lg border p-4">
            <p className="text-espresso flex items-center gap-2 text-sm font-medium">
              <Send className="text-terracotta h-4 w-4" aria-hidden="true" />
              Send a test SMS
            </p>
            <div className="flex flex-col gap-2 sm:flex-row">
              <Input
                type="tel"
                value={testPhone}
                onChange={(event) => setTestPhone(event.target.value)}
                placeholder="0771234567"
                maxLength={20}
                aria-label="Test SMS recipient"
              />
              <Button
                type="button"
                variant="outline"
                className="border-sand text-espresso shrink-0"
                disabled={testing !== null}
                onClick={() => void handleTest('sms')}
              >
                {testing === 'sms' ? 'Sending…' : 'Send test'}
              </Button>
            </div>
            <p className="text-mist-ink text-xs">
              Tests use your saved configuration, so save changes first. Local numbers such as
              0771234567 are converted to the 94771234567 format automatically.
            </p>
          </div>
        </CardContent>
      </Card>

      {/* Event matrix */}
      <Card className="border-mist">
        <CardHeader>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <CardTitle className="font-display text-espresso">Customer events</CardTitle>
              <CardDescription>
                Choose which events reach the customer. We recommend email for every delivery
                update, and SMS only for the order confirmation, delivery completion and POS
                receipt.
              </CardDescription>
            </div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="border-sand text-espresso shrink-0"
              onClick={resetEventsToRecommended}
            >
              Reset to recommended
            </Button>
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          {!emailKeyAvailable && email.enabled && (
            <StatusBanner>
              Email is enabled but no Resend API key is configured. Messages will not send until
              you add a key.
            </StatusBanner>
          )}
          {sms.enabled && (!smsKeyAvailable || !smsSenderAvailable) && (
            <StatusBanner>
              SMS is enabled but the Text.lk API token and/or sender ID is missing. Messages will
              not send until both are provided.
            </StatusBanner>
          )}

          <div className="border-mist overflow-hidden rounded-lg border">
            <div className="bg-linen text-espresso grid grid-cols-[1fr_auto_auto] items-center gap-3 px-4 py-2 text-xs font-semibold uppercase tracking-wide">
              <span>Event</span>
              <span className="w-14 text-center">Email</span>
              <span className="w-14 text-center">SMS</span>
            </div>
            {NOTIFICATION_EVENT_KEYS.map((key) => (
              <div
                key={key}
                className="border-mist grid grid-cols-[1fr_auto_auto] items-center gap-3 border-t px-4 py-3"
              >
                <div className="min-w-0">
                  <p className="text-espresso text-sm font-medium">
                    {NOTIFICATION_EVENT_META[key].label}
                  </p>
                  <p className="text-sand-ink mt-0.5 text-xs">
                    {NOTIFICATION_EVENT_META[key].description}
                  </p>
                </div>
                <div className="flex w-14 justify-center">
                  <Switch
                    id={`notify-event-${key}-email`}
                    aria-label={`${NOTIFICATION_EVENT_META[key].label} email`}
                    checked={events[key].email}
                    onCheckedChange={(checked) => updateEvent(key, 'email', checked)}
                  />
                </div>
                <div className="flex w-14 justify-center">
                  <Switch
                    id={`notify-event-${key}-sms`}
                    aria-label={`${NOTIFICATION_EVENT_META[key].label} SMS`}
                    checked={events[key].sms}
                    onCheckedChange={(checked) => updateEvent(key, 'sms', checked)}
                  />
                </div>
              </div>
            ))}
          </div>

          <div className="border-l-4 border-[#1D4E89] bg-linen text-espresso flex items-start gap-2 rounded-lg p-3 text-sm">
            <Info className="mt-0.5 h-4 w-4 shrink-0 text-[#1D4E89]" aria-hidden="true" />
            <p>
              Guest POS sales and orders without an email/phone are skipped automatically. Internal
              steps such as “prepared for dispatch” and “on hold” never notify customers.
            </p>
          </div>
        </CardContent>
      </Card>

      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <p className="text-mist-ink text-xs">
          Provider keys are encrypted at rest and are never shown again after saving.
        </p>
        <Button
          onClick={() => void handleSave()}
          disabled={!isDirty || saving}
          className="bg-espresso hover:bg-espresso/90 w-full text-white sm:w-auto"
        >
          {saving ? 'Saving…' : 'Save notification settings'}
        </Button>
      </div>
    </div>
  );
}

function ProviderKeyStatus({
  label,
  source,
  configured,
  clearing,
  onClear,
  onCancelClear,
}: {
  label: string;
  source: 'settings' | 'environment' | 'none';
  configured: boolean;
  clearing: boolean;
  onClear?: (() => void) | undefined;
  onCancelClear: () => void;
}) {
  if (clearing) {
    return (
      <p className="flex items-center gap-2 text-xs text-[#9B2226]">
        <KeyRound className="h-3.5 w-3.5" aria-hidden="true" />
        The saved {label.toLowerCase()} will be removed when you save.
        <button type="button" className="underline" onClick={onCancelClear}>
          Undo
        </button>
      </p>
    );
  }

  if (!configured) {
    return (
      <p className="text-mist-ink flex items-center gap-2 text-xs">
        <KeyRound className="h-3.5 w-3.5" aria-hidden="true" />
        No {label.toLowerCase()} configured yet.
      </p>
    );
  }

  return (
    <div className="flex flex-wrap items-center gap-3 text-xs">
      <span className="flex items-center gap-1.5 text-[#1F6F43]">
        <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
        {label} {source === 'environment' ? 'provided by the server environment' : 'saved'}
      </span>
      {source === 'settings' && onClear && (
        <button type="button" className="text-[#9B2226] underline" onClick={onClear}>
          Remove saved key
        </button>
      )}
    </div>
  );
}

function StatusBanner({ children }: { children: ReactNode }) {
  return (
    <div className="flex items-start gap-2 rounded-lg border border-[#D9C7A7] bg-[#FBF5E9] p-3 text-sm text-[#7A5A1E]">
      <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
      <p>{children}</p>
    </div>
  );
}
