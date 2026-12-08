# Email & SMS notifications

Customer-facing transactional messages are configured from **Settings → Email & SMS**
(`/settings/notifications`). Configuration is stored per tenant under
`Tenant.settings.notifications`, so no migration is required.

## Providers

### Email — Resend

1. Create a Resend account and add the sending domain.
2. Add the DNS records Resend shows (for example in Cloudflare) and wait for the
   domain to verify.
3. Copy an API key (`re_…`) and paste it into **Settings → Email & SMS**.
4. Set the **From address** to an address on the verified domain, e.g.
   `orders@example.com`. The **From name** defaults to the tenant name.
5. Use **Send test email** to confirm delivery.

Stored API keys are encrypted with AES-256-GCM (`enc:v1:` prefix) using
`NOTIFICATION_CREDENTIALS_KEY`, falling back to `AUTH_SECRET` /
`NEXTAUTH_SECRET`. The API never returns a saved key to the browser.

Deployment-level fallbacks are still supported: `RESEND_API_KEY` and
`EMAIL_FROM_ADDRESS`.

### SMS — Text.lk

1. Copy the API token from the Text.lk dashboard (**Developers**).
2. Request/enter an approved sender ID (up to 11 alphanumeric characters).
3. Paste both into **Settings → Email & SMS** and use **Send test SMS**.

The transport calls `POST https://app.text.lk/api/v3/sms/send` with a Bearer
token and the documented `{ recipient, sender_id, type: "plain", message }`
body. Local numbers (`0771234567`) are normalized to `94771234567`.

Deployment-level fallbacks are also supported: `TEXTLK_API_KEY` (or
`SMS_API_KEY`) and `TEXTLK_SENDER_ID` (or `SMS_SENDER_ID`).

## Events and channels

Each event has an independent Email and SMS switch. A channel only sends when
**both** its master switch and the event switch are on.

| Event | Default email | Default SMS |
| --- | --- | --- |
| Order placed (website checkout) | on | on |
| Sale completed (POS) | on | on |
| Order dispatched | on | off |
| In transit | on | off |
| Out for delivery | on | off |
| Delivered | on | on |
| Delivery failed | on | off |
| Returned | on | off |
| Canceled | on | off |

Internal steps (`PENDING_DISPATCH`, `HOLD`) never notify customers. Orders with
no email/phone are skipped, and guest POS sales are skipped.

Delivery statuses are wired in one place each: website checkout, manual bulk
status changes, dispatch, courier tracking sync, cancellation and recovery
(redelivery/permanent cancel).

## Behaviour notes

- Sends are best-effort and happen after the database transaction commits. A
  provider outage never rolls back a sale, order or status change.
- The tracking link in order emails is only included for storefront orders and
  points at `/{tenantSlug}/track`.
- Changing provider credentials is audited (`SETTINGS_CHANGED`), but the audit
  entry only records whether a key is configured — never the secret itself.
