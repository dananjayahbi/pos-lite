# Dev server 404s after a production build

`next dev` on port 3003 served 404 for several dynamic routes (product detail,
per-product stock history, stock-control APIs, barcode lookup, category/brand
detail and delete, public storefront) while a clean compile of the same source
worked (ARGUS #180).

## Cause

Dev and production shared the `.next` dist directory. A `next build` leaves a
production route manifest and prebuilt chunks there; starting (or restarting)
`next dev` on the same directory reused that stale manifest, so routes that only
exist in the dev build were not registered and answered 404. Wiping the cache
until the next rebuild always fixed it.

## Fix

`next.config.ts` now picks a separate dist dir:

```ts
distDir: process.env.NODE_ENV === 'development' ? '.next-dev' : '.next',
```

- `next dev` builds into `.next-dev` (git-ignored).
- `next build` / `next start` keep using `.next`.

A production build no longer invalidates the dev server, and switching between
dev and prod never requires deleting the other cache.

For an already-broken environment (or after upgrading Next), run:

```bash
yarn dev:clean
```

`dev:clean` removes both `.next-dev` and `.next` and then starts the dev server;
`yarn dev` alone is enough once the directories exist.

## Verified route families (ARGUS #1226, #1239, #1244)

A second round of live HTML 404s on the running 3003 instance was checked against
source. All of these exist at the exact paths the client calls, export the right
HTTP methods, and return the JSON envelope (CSV for the attendance export):

- `GET/POST /api/store/payroll/runs/[id]/exports/{preflight,bank-sheet,statutory,summary}`
- `GET /api/store/payroll/runs/[id]/payslips/[userId]` and
  `POST .../payslips/[userId]/email`
- `POST /api/store/payroll/runs/[id]/pay`
- `GET /api/store/staff/[id]/attendance/export`

`next typegen` lists every one of them in `AppRouteHandlerRoutes`, so there is no
missing route or method in the source. The live 404s are the stale dist/route
manifest described above; restart with `yarn dev:clean`. The per-staff monthly
download was additionally unreachable because the staff detail page crashed on a
hook-order bug (ARGUS #1221, fixed), so after the restart both the page and the
export work.

Unmatched `/api/**` calls now also answer with the JSON `NOT_FOUND` envelope
instead of a styled HTML 404 (ARGUS #1165), which keeps this class of failure
diagnosable from the client.
