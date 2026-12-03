import type { NextConfig } from "next";
import { withSentryConfig } from "@sentry/nextjs";

const nextConfig: NextConfig = {
  // Dev and production builds must not share `.next`. A `next build` writes a
  // production route manifest; starting `next dev` on top of it served 404 for
  // dynamic routes (product detail, stock history, barcode lookup, category /
  // brand detail, storefront) until the cache was wiped (ARGUS #180).
  distDir: process.env.NODE_ENV === 'development' ? '.next-dev' : '.next',
  // Ship a minimal server bundle (server.js + traced node_modules) so the
  // production VPS only runs prebuilt artifacts instead of installing deps.
  output: 'standalone',
  // Allow cross-origin requests in dev mode. The admin UI is reached via the
  // /etc/hosts-mapped `admin.ruhunuwedagedara.lk` hostname, and the storefront
  // subdomain may issue `/_next/*` requests when its pages embed URLs that
  // reference the admin (image optimization, link prefetches). Without these,
  // Next.js warns and may block requests in a future major version. See:
  // https://nextjs.org/docs/app/api-reference/config/next-config-js/allowedDevOrigins
  allowedDevOrigins: [
    'admin.ruhunuwedagedara.lk',
    'ruhunuwedagedara.lk',
    'localhost',
    '127.0.0.1',
    '192.168.1.92',
    // LAN addresses this machine has held, so a phone/other PC on the same
    // network can load the app. Next matches these as exact hostnames, so
    // every address a developer uses must be listed — add yours when it
    // changes (`ipconfig`). Without this, `/_next/*` answers 403 and the page
    // renders blank even though the HTML itself is served.
    '192.168.1.244',
    '192.168.1.209',
    // VS Code / GitHub dev tunnels (`xxxx-3003.use.devtunnels.ms`) forward to
    // this server so remote viewers can use the app. Next treats the forwarded
    // origin as cross-site and answers 403 for `/_next/*` (HMR + chunks) unless
    // it is allowlisted. Set NEXT_DEV_TUNNEL_ORIGIN to your tunnel hostname.
    '*.use.devtunnels.ms',
    // localhost.run free tunnels (`<id>.lhr.life`). Same reason as above.
    '*.lhr.life',
    ...(process.env.NEXT_DEV_TUNNEL_ORIGIN ? [process.env.NEXT_DEV_TUNNEL_ORIGIN] : []),
  ],
  images: {
    // Local dev on this machine resolves public hosts (pub-*.r2.dev, res.cloudinary.com)
    // through a DNS proxy that answers with private-range IPs (198.18.x.x / fc00::5).
    // Next 16 refuses upstream images resolving to private IPs, which broke every
    // remote product/staff image with a 400. The host allowlist below still gates
    // which upstreams may be optimized.
    dangerouslyAllowLocalIP: process.env.NODE_ENV === "development",
    remotePatterns: [
      {
        protocol: "https",
        hostname: "*.supabase.co",
        pathname: "/storage/v1/object/public/**",
      },
      {
        protocol: "https",
        hostname: "res.cloudinary.com",
      },
      // Cloudflare R2 public dev hostnames (`<bucket-id>.r2.dev`) are used by
      // the default `CLOUDFLARE_R2_PUBLIC_BASE_URL`. Add any custom CDN domain
      // here when one is configured.
      {
        protocol: "https",
        hostname: "*.r2.dev",
      },
    ],
  },
};

export default withSentryConfig(nextConfig, {
  org: process.env.SENTRY_ORG || "ayurpos",
  project: process.env.SENTRY_PROJECT || "ayurpos",
  silent: process.env.NODE_ENV === "production",
  sourcemaps: { disable: true },
});
