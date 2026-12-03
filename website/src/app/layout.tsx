import localFont from 'next/font/local';
import type { Metadata } from 'next';
import { SITE } from '@/config/site';
import './globals.css';

/**
 * Root layout for the customer-facing storefront.
 *
 * The site is hosted on the bare domain (e.g. ruhunuwedagedara.lk)
 * and renders at /[tenantSlug]. The Admin lives on a separate subdomain.
 *
 * Design system (Wedagedara Ayurveda theme):
 *   - Cinzel        (serif)       → display / headings / CTA buttons
 *   - Plus Jakarta Sans (sans)    → body, labels, inputs, prices
 *   - Playfair Display (accent)   → italic editorial text
 *
 * Legacy variable names (--font-poppins / --font-dm-serif / --font-cormorant /
 * --font-jost) are aliased in globals.css so existing components keep working.
 */

// Fonts are vendored under ./fonts so production builds never depend on
// fonts.googleapis.com (the build host may be offline or behind a proxy).
const cinzel = localFont({
  src: './fonts/cinzel-latin-var.woff2',
  weight: '500 900',
  style: 'normal',
  variable: '--font-cinzel',
  display: 'swap',
});

const plusJakarta = localFont({
  src: './fonts/plus-jakarta-sans-latin-var.woff2',
  weight: '300 700',
  style: 'normal',
  variable: '--font-plus-jakarta',
  display: 'swap',
});

const playfair = localFont({
  src: [
    {
      path: './fonts/playfair-display-latin-var.woff2',
      weight: '400 700',
      style: 'normal',
    },
    {
      path: './fonts/playfair-display-latin-italic-var.woff2',
      weight: '400 700',
      style: 'italic',
    },
  ],
  variable: '--font-playfair',
  display: 'swap',
});

export const metadata: Metadata = {
  title: {
    default: 'Ruhunuwedagedara',
    template: '%s | Ruhunuwedagedara',
  },
  description: 'Premium Ayurveda products crafted with natural ingredients.',
  metadataBase: new URL(SITE.siteUrl),
  openGraph: {
    type: 'website',
    siteName: 'Ruhunuwedagedara',
    locale: 'en_LK',
  },
  robots: {
    index: true,
    follow: true,
  },
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html
      lang="en"
      className={`${cinzel.variable} ${plusJakarta.variable} ${playfair.variable}`}
    >
      <head>
        {/* Font Awesome 6 (icon set used across the design) */}
        <link
          rel="stylesheet"
          href="https://cdnjs.cloudflare.com/ajax/libs/font-awesome/6.5.1/css/all.min.css"
        />
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="" />
      </head>
      <body
        className="antialiased"
        style={{ fontFamily: 'var(--font-plus-jakarta), sans-serif' }}
      >
        {children}
      </body>
    </html>
  );
}