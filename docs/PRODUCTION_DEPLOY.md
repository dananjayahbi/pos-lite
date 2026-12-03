# RuhunuWedagedara — Production Deployment

First production deployment (2026-12). Two servers, built locally, artifacts shipped to the app server.

## Topology

```
Internet
  │
  ├─ admin.ruhunuwedagedara.lk ─┐
  └─ ruhunuwedagedara.lk ───────┤
                                ▼
                  ERP server  217.78.237.75
                  Nginx :80/:443
                    ├─ 127.0.0.1:3003  ERP      (Next.js standalone)
                    └─ 127.0.0.1:3002  Website  (Next.js standalone)

                  DB server   77.37.96.153
                  PostgreSQL 17 :5432  (TLS, firewall: ERP IP only)
```

Both hosts: Ubuntu 24.04, 2 vCPU, 3.5 GiB RAM, 15 GiB disk, 2 GiB swap added.
Database timezone UTC; app server timezone Asia/Colombo.

## Paths and services (ERP server)

| Item | Path / unit |
|---|---|
| ERP release root | `/opt/ruhunuwedagedara/erp/releases/<release>/` |
| ERP active symlink | `/opt/ruhunuwedagedara/erp/current` |
| Website release root | `/opt/ruhunuwedagedara/website/releases/<release>/` |
| Website active symlink | `/opt/ruhunuwedagedara/website/current` |
| Runtime env | `/etc/ruhunuwedagedara/erp.env`, `/etc/ruhunuwedagedara/website.env` (root:ruhunuwedagedara 750) |
| Process manager | PM2 (`ruhunuwedagedara-erp`, `ruhunuwedagedara-website`), booted by `pm2-ruhunuwedagedara.service` |
| PM2 ecosystem | `/opt/ruhunuwedagedara/ecosystem.config.js` |
| PM2 logs | `/var/log/ruhunuwedagedara/*.log` (+ pm2-logrotate, 20 MB × 7) |
| Nginx | `/etc/nginx/sites-available/ruhunuwedagedara-erp` |
| Activate helper | `/usr/local/bin/ruhunuwedagedara-deploy <erp\|website> <release>` |

Both Node processes run as the unprivileged `ruhunuwedagedara` user and bind to loopback.

## Database

- Host `77.37.96.153`, port `5432`, database `ruhunuwedagedara`, role `ruhunuwedagedara_app` (owner).
- TLS is enabled with a self-signed server certificate. Connection string uses
  `sslmode=no-verify`, which encrypts the connection but does not verify the CA.
- `pg_hba.conf` only accepts TLS connections from `217.78.237.75/32` (ERP server).
  A temporary rule was added for the build machine during the first build and removed after.
- Credentials are stored root-only at `/root/.ruhunuwedagedara/db-credentials.txt` on the DB server.
- Tuning: 768 MB shared_buffers, 2 GB effective_cache, 60 connections,
  `pg_stat_statements`, slow-query log at 1 s.
- Nightly logical backup: `ruhunuwedagedara-pg-backup.timer` (02:30 UTC) writes
  `/var/backups/postgres/ruhunuwedagedara-*.dump` and globals, keeps 14 days.

### Connect with pgAdmin (recommended: ServerMind tunnel)

The database is not exposed to the internet. Use the ServerMind tunnel so the
traffic stays inside the SSH session:

1. ServerMind → **Sessions** → `RuhunuWedagedara-Database-Server` → **Tunnel**.
2. Local port `5433` (or any free port), remote host `127.0.0.1`, remote port `5432`.
3. In pgAdmin → **Register → Server**:
   - Name: `RuhunuWedagedara Production`
   - Host: `127.0.0.1`
   - Port: the local port from step 2
   - Maintenance database: `ruhunuwedagedara`
   - Username: `ruhunuwedagedara_app`
   - Password: from `/root/.ruhunuwedagedara/db-credentials.txt`
   - SSL mode: `Require`
4. Save. Keep the tunnel open while working; close it when done.

Direct remote access is intentionally impossible; do not open 5432 publicly.

### Backup / restore

```bash
# manual backup on the DB server
sudo /usr/local/bin/ruhunuwedagedara-pg-backup.sh

# restore into an empty database
sudo -u postgres createdb -O ruhunuwedagedara_app ruhunuwedagedara_restore
sudo -u postgres pg_restore -d ruhunuwedagedara_restore --no-owner --no-privileges \
  /var/backups/postgres/ruhunuwedagedara-YYYYMMDD-HHMM.dump
```

Copy dumps off-host regularly (R2 or another machine); 15 GiB of local disk is
not a backup strategy.

## Release process (build local, ship artifact)

The ERP and website are built on the developer machine inside **WSL Ubuntu**
(Linux build avoids Windows-only `node:` chunk tracing and produces Linux
`sharp` binaries). Docker is not used.

```powershell
# 1. sync source into WSL and build (scripts kept in the dev temp dir)
wsl -d Ubuntu -- bash /mnt/c/Users/Tuf/AppData/Local/Temp/opencode/wsl-setup.sh
wsl -d Ubuntu -- bash /mnt/c/Users/Tuf/AppData/Local/Temp/opencode/wsl-build-erp.sh
wsl -d Ubuntu -- bash /mnt/c/Users/Tuf/AppData/Local/Temp/opencode/wsl-build-website.sh
```

Each script writes `erp-release.tar.gz` / `website-release.tar.gz`. Upload via
ServerMind, then:

```bash
sudo mkdir -p /opt/ruhunuwedagedara/erp/releases/<release>
sudo tar -xzf /tmp/erp-release.tar.gz -C /opt/ruhunuwedagedara/erp/releases/<release>
sudo chown -R ruhunuwedagedara:ruhunuwedagedara /opt/ruhunuwedagedara/erp/releases/<release>
sudo ruhunuwedagedara-deploy erp <release>
```

Rollback is the same command with the previous release name.

## Cloudflare

| Type | Name | Content | Proxy |
|---|---|---|---|
| A | `@` | `217.78.237.75` | Proxied |
| A | `www` | `217.78.237.75` | Proxied |
| A | `admin` | `217.78.237.75` | Proxied |

TLS: Cloudflare **Full (strict)**, origin certificate issued by Let's Encrypt via
Certbot (HTTP-01, issued while records were DNS-only). Enable **Always Use HTTPS**.

## Environment variables

Runtime secrets live only in `/etc/ruhunuwedagedara/*.env` and are never committed.
Build-time values (anything `NEXT_PUBLIC_*` and the inlined
`INTERNAL_BRIDGE_SECRET`) must be identical at build and runtime.

Important current values:
- `DATABASE_URL` → DB server public IP, `sslmode=no-verify`
- `AUTH_URL` / `NEXTAUTH_URL` → `https://admin.ruhunuwedagedara.lk`
- `NEXT_PUBLIC_API_BASE_URL` (website) → `https://admin.ruhunuwedagedara.lk`
- `REVALIDATION_SECRET` shared by both apps (rotate both at the same time)
- `PAYHERE_SANDBOX=true` — switch to live credentials when the merchant goes live
- Storage: Cloudflare R2, **client account**, bucket `ruhunuwedagedara`

### Cloudflare R2 credentials

Production uses the client's R2 account. The personal test account is kept directly
below the production block, fully commented, until the validation period ends.

Both blocks live together in the ERP environment so switching is a matter of
commenting/uncommenting 10 lines:

- server: `/etc/ruhunuwedagedara/erp.env`
- production build: `C:\Users\Tuf\.ruhunuwedagedara\erp.build.env`
- local dev: `erp/.env` (personal account active there)

Rules:

- `CLOUDFLARE_R2_ENDPOINT_URL` is the **account** endpoint, without the bucket
  name: `https://<account-id>.r2.cloudflarestorage.com`. The app uses path-style
  addressing, so the SDK appends the bucket. Including it in the endpoint
  produces `.../<bucket>/<bucket>/<key>` and uploads fail.
- `CLOUDFLARE_R2_PUBLIC_BASE_URL` is the bucket's public `r2.dev` URL (or a
  custom CDN domain later). Product images are stored under
  `<tenant-id>/variants/...`.
- Keep `CLOUDFLARE_R2_ACCOUNT_ID` on its own line. A concatenated line such as
  `DEPLOYMENT_ENVIRONMENT="production"CLOUDFLARE_R2_ACCOUNT_ID="..."` silently
  leaves the account ID unset and every upload fails.

Validation (2026-12-03): logged in as the tenant owner, created a product with a
main image, confirmed the app wrote the original and thumbnail under
`<tenant-id>/variants/` in `ruhunuwedagedara`, confirmed the public URL rendered,
then removed the product, category, and test objects.

Not configured yet (features degrade gracefully): `RESEND_API_KEY`,
WhatsApp Cloud API, SMS gateway, courier production credentials, live PayHere.

## Migrations

The original 54-migration chain could not create a fresh database (30+ enums were
never created by any migration — dev used `prisma db push`). The chain is archived
at `erp/prisma/migrations_legacy/` and replaced by
`erp/prisma/migrations/20261203000000_baseline/`, generated from the schema.

Commands (run from `erp/`, with production `DATABASE_URL`):

```bash
npx prisma migrate deploy
```

Future schema changes should add new migrations on top of the baseline.

## First logins

| Role | Email | Password |
|---|---|---|
| Super admin | `ruhunuwedagedara.lk@gmail.com` | delivered out-of-band |
| Tenant owner | `owner@ruhunuwedagedara.lk` | delivered out-of-band |

Change the owner email/password from **Settings → Users** once the real mailbox is chosen.
