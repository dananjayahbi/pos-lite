'use client';

import { useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Skeleton } from '@/components/ui/skeleton';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { CourierSettingsSaveError, useCourierSettings } from '@/hooks/delivery';
import { WaybillPreviewPanel } from '@/components/delivery/labels/WaybillPreviewPanel';
import type { CourierEnv } from '@/generated/prisma/client';
import {
  buildCourierSettingsPayload,
  validateCourierActivation,
} from '@/lib/courier/settings.core';

interface CourierAccountData {
  env?: CourierEnv | null;
  email?: string | null;
  // GET returns a redacted mask when a secret is stored (never the secret).
  password?: string | null;
  apiKey?: string | null;
  isActive?: boolean | null;
}

const ENV_OPTIONS: { value: CourierEnv; label: string }[] = [
  { value: 'STAGING', label: 'Staging (test)' },
  { value: 'PRODUCTION', label: 'Production (live)' },
];

export function CourierSettingsForm({
  initialTab = 'account',
}: {
  initialTab?: 'account' | 'waybill-preview';
}) {
  const queryClient = useQueryClient();
  const { data, isLoading, isError, isFetching, refetch, save } = useCourierSettings();
  const account = data as CourierAccountData | undefined;

  const [env, setEnv] = useState<CourierEnv>('STAGING');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [isActive, setIsActive] = useState(false);
  const [syncingLocations, setSyncingLocations] = useState(false);
  const [editApiKey, setEditApiKey] = useState(false);
  const [removeApiKey, setRemoveApiKey] = useState(false);
  const [editPassword, setEditPassword] = useState(false);
  const [removePassword, setRemovePassword] = useState(false);
  const [testingConnection, setTestingConnection] = useState(false);
  const [connectionStatus, setConnectionStatus] = useState<string | null>(null);
  /** ARGUS #1199: server/client validation issues, keyed by form field. */
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const hydrated = useRef(false);

  function markDirty() {
    setConnectionStatus(null);
  }

  function clearFieldError(field: string) {
    setFieldErrors((previous) => {
      if (!(field in previous)) return previous;
      const next = { ...previous };
      delete next[field];
      return next;
    });
  }

  function displayFieldError(field: string): string | undefined {
    const message = fieldErrors[field];
    if (!message) return undefined;
    // Swap zod's terse defaults for the copy the issue asked for.
    if (message.toLowerCase() === 'invalid email') return 'Enter a valid email address';
    if (/^String must contain at most \d+ character\(s\)$/i.test(message)) {
      return 'This value is too long';
    }
    return message;
  }

  // Hydrate local state once the account loads (never clobber in-progress edits).
  useEffect(() => {
    if (!account || hydrated.current) return;
    hydrated.current = true;
    setEnv(account.env ?? 'STAGING');
    setEmail(account.email ?? '');
    setIsActive(account.isActive ?? false);
  }, [account]);

  function buildPayload(): Record<string, unknown> {
    // ARGUS #513: always send the clearable fields so an empty email, pickup
    // address or origin actually clears the stored value. Only the active
    // environment's credential is sent: production uses the API key, staging
    // uses email/password.
    return buildCourierSettingsPayload({
      env,
      email,
      password: env === 'PRODUCTION' ? '' : password,
      apiKey: env === 'PRODUCTION' ? apiKey : '',
      isActive,
      clearPassword: env === 'STAGING' && removePassword,
      clearApiKey: env === 'PRODUCTION' && removeApiKey,
    });
  }

  /** Client-side activation guard; the server re-checks the merged account. */
  function activationIssues() {
    return validateCourierActivation({
      env,
      isActive,
      email: env === 'PRODUCTION' ? (email || null) : email,
      password:
        env === 'PRODUCTION'
          ? null
          : password || (!removePassword && account?.password ? 'stored' : ''),
      apiKey:
        env === 'PRODUCTION'
          ? apiKey || (!removeApiKey && account?.apiKey ? 'stored' : '')
          : null,
    });
  }

  async function handleSave() {
    setFieldErrors({});
    if (isActive) {
      const issues = activationIssues();
      if (issues.length > 0) {
        // Map activation issues to the same inline fields the server uses.
        setFieldErrors(
          Object.fromEntries(issues.map((issue) => [issue.field, issue.message])),
        );
        return;
      }
    }
    save.mutate(buildPayload(), {
      onSuccess: () => {
        setConnectionStatus(null);
        setApiKey('');
        setPassword('');
        setEditApiKey(false);
        setEditPassword(false);
        setRemoveApiKey(false);
        setRemovePassword(false);
      },
      onError: (error) => {
        if (error instanceof CourierSettingsSaveError) setFieldErrors(error.fieldErrors);
      },
    });
  }

  /**
   * ARGUS #513: sync against the UNSAVED form values. Nothing is persisted
   * except the location cache, so a failed sync cannot leave a bad account
   * active.
   */
  async function handleSyncLocations() {
    if (!email && !apiKey && !account?.email && !account?.apiKey) {
      toast.error('Add an email or API key to your Trans Express account first');
      return;
    }
    setSyncingLocations(true);
    try {
      const res = await fetch('/api/store/delivery/locations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(buildPayload()),
      });
      const json = (await res.json()) as { success: boolean; error?: { message?: string } };
      if (!json.success) throw new Error(json.error?.message ?? 'Location sync failed');
      await queryClient.invalidateQueries({ queryKey: ['locations'] });
      toast.success('Locations synced. Save the account to keep these changes.');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Failed to sync locations');
    } finally {
      setSyncingLocations(false);
    }
  }

  /**
   * M24-01: verify credentials before dispatching.
   *
   * ARGUS #513: this is a dry run against the current form values. It does NOT
   * save first, so a failed test never leaves invalid or partial credentials
   * (or an activated account) persisted.
   */
  async function handleTestConnection() {
    if (!email && !apiKey && !account?.email && !account?.apiKey) {
      toast.error('Add an email or API key to your Trans Express account first');
      return;
    }
    if (env === 'PRODUCTION' && editApiKey && !apiKey.trim()) {
      toast.error('Enter the new API key or keep the saved key before testing');
      return;
    }
    if (env === 'STAGING' && editPassword && !password) {
      toast.error('Enter the new password or keep the saved password before testing');
      return;
    }
    setTestingConnection(true);
    setConnectionStatus(null);
    try {
      const res = await fetch('/api/store/delivery/settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(buildPayload()),
      });
      const json = (await res.json()) as {
        success: boolean;
        data?: { env?: string; tokenType?: string; persisted?: boolean };
        error?: { message?: string };
      };
      if (!json.success) throw new Error(json.error?.message ?? 'Connection test failed');
      const envLabel = json.data?.env === 'PRODUCTION' ? 'Production' : 'Staging';
      const methodLabel =
        json.data?.tokenType === 'API_KEY'
          ? apiKey.trim()
            ? 'new API key'
            : 'saved API key'
          : password
            ? 'new password'
            : 'saved password';
      setConnectionStatus(
        `Connection verified (${envLabel}, ${methodLabel}). Not saved yet - press Save account to keep these details.`,
      );
      toast.success('Trans Express connection verified. Save the account to keep these changes.');
    } catch (error) {
      setConnectionStatus(null);
      toast.error(error instanceof Error ? error.message : 'Connection test failed');
    } finally {
      setTestingConnection(false);
    }
  }

  if (isLoading) {
    return (
      <div className="space-y-6">
        <Skeleton className="h-10 w-64" />
        <Skeleton className="h-64 w-full" />
      </div>
    );
  }

  // ARGUS #1197: a failed account read must never hydrate the form with blank
  // defaults. Saving that blank form would overwrite (destroy) the live courier
  // account, so the form is not rendered at all until the read succeeds.
  if (isError || !account) {
    return (
      <div className="space-y-6">
        <div>
          <h1 className="font-display text-2xl font-bold text-espresso">Courier settings</h1>
          <p className="mt-1 text-sm text-sand-ink">
            Configure the Trans Express account used to dispatch deliveries.
          </p>
        </div>
        <Card className="border-red-200">
          <CardContent className="flex flex-col items-center gap-3 py-12 text-center">
            <p className="font-medium text-red-700">Courier account could not be loaded.</p>
            <p className="text-sm text-red-600">
              The form stays disabled so a blank page cannot overwrite the saved account.
            </p>
            <Button
              variant="outline"
              className="border-red-300 text-red-700 hover:bg-red-50"
              onClick={() => void refetch()}
              disabled={isFetching}
            >
              <RefreshCw className={`mr-2 h-4 w-4 ${isFetching ? 'animate-spin' : ''}`} />
              Retry
            </Button>
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-bold text-espresso">Courier settings</h1>
        <p className="mt-1 text-sm text-sand-ink">
          Configure the Trans Express account used to dispatch deliveries. In production, paste the
          API key from the Trans Express portal (or use email/password on staging).
        </p>
      </div>

      <Tabs defaultValue={initialTab} className="gap-4">
        <TabsList>
          <TabsTrigger value="account" className="font-body px-3">
            Courier Account
          </TabsTrigger>
          <TabsTrigger
            value="waybill-preview"
            className="font-body px-3"
            data-testid="courier-tab-waybill-preview"
          >
            Waybill Preview
          </TabsTrigger>
        </TabsList>

        <TabsContent value="account">
      <Card className="border-mist">
        <CardHeader>
          <CardTitle className="font-display text-espresso">Trans Express account</CardTitle>
          <CardDescription>
            The account is marked active before dispatch uses it. Credentials are stored per store.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-2 gap-4 rounded-lg border border-mist p-4">
            <div>
              <Label htmlFor="courier-active">Account active</Label>
              <p className="text-sm text-sand-ink">Enable live dispatch against this courier account.</p>
            </div>
            <Switch
              id="courier-active"
              checked={isActive}
              onCheckedChange={(checked) => {
                setIsActive(checked);
                markDirty();
              }}
            />
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label>Environment</Label>
              <Select
                value={env}
                onValueChange={(v) => {
                  setEnv(v as CourierEnv);
                  setFieldErrors({});
                  setEditApiKey(false);
                  setRemoveApiKey(false);
                  setEditPassword(false);
                  setRemovePassword(false);
                  setApiKey('');
                  setPassword('');
                  markDirty();
                }}
              >
                <SelectTrigger>
                  <SelectValue placeholder="Select environment" />
                </SelectTrigger>
                <SelectContent>
                  {ENV_OPTIONS.map((option) => (
                    <SelectItem key={option.value} value={option.value}>
                      {option.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            {env === 'PRODUCTION' ? (
              <div className="space-y-1.5 sm:col-span-2">
                <Label htmlFor="courier-apikey">API key</Label>
                {account?.apiKey && !editApiKey && !removeApiKey ? (
                  <>
                    <div className="flex flex-wrap items-center gap-2">
                      <Input
                        id="courier-apikey"
                        value="••••••••••••"
                        readOnly
                        aria-label="Saved API key (masked)"
                        className="text-espresso min-w-0 flex-1 font-mono tracking-widest"
                      />
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        className="border-sand text-espresso hover:bg-sand h-8"
                        onClick={() => {
                          setEditApiKey(true);
                          setApiKey('');
                          clearFieldError('apiKey');
                          markDirty();
                        }}
                      >
                        Replace
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        className="border-sand text-red-700 hover:bg-red-50 h-8"
                        onClick={() => {
                          setRemoveApiKey(true);
                          setApiKey('');
                          setEditApiKey(false);
                          clearFieldError('apiKey');
                          markDirty();
                        }}
                      >
                        Remove
                      </Button>
                    </div>
                    <p className="text-sand-ink text-xs">
                      Saved API key is masked. Replace it with a new key or remove it.
                    </p>
                  </>
                ) : (
                  <>
                    <Input
                      id="courier-apikey"
                      type="password"
                      value={apiKey}
                      onChange={(e) => {
                        const value = e.target.value;
                        setApiKey(value);
                        setEditApiKey(true);
                        if (value.trim()) setRemoveApiKey(false);
                        clearFieldError('apiKey');
                        markDirty();
                      }}
                      placeholder={
                        removeApiKey
                          ? 'Saved key will be removed on save - enter a new key to replace'
                          : account?.apiKey
                            ? 'Enter new API key'
                            : 'Production bearer token'
                      }
                      autoComplete="new-password"
                      aria-invalid={Boolean(displayFieldError('apiKey'))}
                    />
                    {account?.apiKey && editApiKey && !removeApiKey ? (
                      <button
                        type="button"
                        className="text-mist-ink hover:text-espresso font-body text-xs underline underline-offset-2"
                        onClick={() => {
                          setEditApiKey(false);
                          setApiKey('');
                          clearFieldError('apiKey');
                          markDirty();
                        }}
                      >
                        Keep saved key
                      </button>
                    ) : null}
                    {removeApiKey ? (
                      <div className="text-warning flex flex-wrap items-center gap-2 text-xs">
                        <span>Saved API key will be removed when you save.</span>
                        <button
                          type="button"
                          className="hover:text-espresso underline underline-offset-2"
                          onClick={() => {
                            setRemoveApiKey(false);
                            markDirty();
                          }}
                        >
                          Undo
                        </button>
                      </div>
                    ) : null}
                    {displayFieldError('apiKey') && (
                      <p className="text-terracotta text-sm">{displayFieldError('apiKey')}</p>
                    )}
                    <p className="text-sand-ink text-xs">
                      Production uses a Trans Express API key from the portal. No email or password
                      is needed.
                    </p>
                  </>
                )}
              </div>
            ) : (
              <>
                <div className="space-y-1.5">
                  <Label htmlFor="courier-email">Email</Label>
                  <Input
                    id="courier-email"
                    type="email"
                    value={email}
                    onChange={(e) => {
                      setEmail(e.target.value);
                      clearFieldError('email');
                      markDirty();
                    }}
                    placeholder="account@example.com"
                    autoComplete="off"
                    aria-invalid={Boolean(displayFieldError('email'))}
                  />
                  {displayFieldError('email') && (
                    <p className="text-terracotta text-sm">{displayFieldError('email')}</p>
                  )}
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="courier-password">Password</Label>
                  {account?.password && !editPassword && !removePassword ? (
                    <>
                      <div className="flex flex-wrap items-center gap-2">
                        <Input
                          id="courier-password"
                          value="••••••••••••"
                          readOnly
                          aria-label="Saved password (masked)"
                          className="text-espresso min-w-0 flex-1 font-mono tracking-widest"
                        />
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          className="border-sand text-espresso hover:bg-sand h-8"
                          onClick={() => {
                            setEditPassword(true);
                            setPassword('');
                            clearFieldError('password');
                            markDirty();
                          }}
                        >
                          Replace
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          className="border-sand text-red-700 hover:bg-red-50 h-8"
                          onClick={() => {
                            setRemovePassword(true);
                            setPassword('');
                            setEditPassword(false);
                            clearFieldError('password');
                            markDirty();
                          }}
                        >
                          Remove
                        </Button>
                      </div>
                      <p className="text-sand-ink text-xs">
                        Saved password is masked. Replace it with a new password or remove it.
                      </p>
                    </>
                  ) : (
                    <>
                      <Input
                        id="courier-password"
                        type="password"
                        value={password}
                        onChange={(e) => {
                          const value = e.target.value;
                          setPassword(value);
                          setEditPassword(true);
                          if (value.trim()) setRemovePassword(false);
                          clearFieldError('password');
                          markDirty();
                        }}
                        placeholder={
                          removePassword
                            ? 'Saved password will be removed on save - enter a new password'
                            : account?.password
                              ? 'Enter new password'
                              : 'For staging login'
                        }
                        autoComplete="new-password"
                        aria-invalid={Boolean(displayFieldError('password'))}
                      />
                      {account?.password && editPassword && !removePassword ? (
                        <button
                          type="button"
                          className="text-mist-ink hover:text-espresso font-body text-xs underline underline-offset-2"
                          onClick={() => {
                            setEditPassword(false);
                            setPassword('');
                            clearFieldError('password');
                            markDirty();
                          }}
                        >
                          Keep saved password
                        </button>
                      ) : null}
                      {removePassword ? (
                        <div className="text-warning flex flex-wrap items-center gap-2 text-xs">
                          <span>Saved password will be removed when you save.</span>
                          <button
                            type="button"
                            className="hover:text-espresso underline underline-offset-2"
                            onClick={() => {
                              setRemovePassword(false);
                              markDirty();
                            }}
                          >
                            Undo
                          </button>
                        </div>
                      ) : null}
                      {displayFieldError('password') && (
                        <p className="text-terracotta text-sm">{displayFieldError('password')}</p>
                      )}
                    </>
                  )}
                </div>
                <p className="text-sand-ink text-xs sm:col-span-2">
                  Staging uses your Trans Express account email and password. An API key is not
                  needed.
                </p>
              </>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-3 border-t border-mist pt-4">
            {connectionStatus ? (
              <p
                role="status"
                className="w-full rounded-md border border-green-200 bg-green-50 px-3 py-2 text-xs text-green-800"
              >
                {connectionStatus}
              </p>
            ) : null}
            <Button
              variant="outline"
              onClick={handleTestConnection}
              disabled={testingConnection}
            >
              {testingConnection ? 'Testing...' : 'Test connection'}
            </Button>
            <Button onClick={handleSave} disabled={save.isPending}>
              {save.isPending ? 'Saving…' : 'Save account'}
            </Button>
            <Button
              variant="outline"
              onClick={handleSyncLocations}
              disabled={syncingLocations}
            >
              {syncingLocations ? 'Syncing…' : 'Sync locations now'}
            </Button>
          </div>
        </CardContent>
      </Card>
        </TabsContent>

        <TabsContent value="waybill-preview">
          <WaybillPreviewPanel />
        </TabsContent>
      </Tabs>
    </div>
  );
}
