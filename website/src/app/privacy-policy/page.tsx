// Top-level Privacy Policy page at /privacy-policy — renders for the default
// tenant with a clean URL (no tenant slug prefix).

import type { Metadata } from 'next';
import { PolicyPageContent } from '@/components/website/shared-pages/PolicyPageContent';
import { SITE } from '@/config/site';

export const metadata: Metadata = {
  title: 'Privacy Policy',
  description:
    'How we collect, use, share and protect your personal information when you shop with us.',
  alternates: { canonical: '/privacy-policy' },
};

export default function PrivacyPolicyRootPage() {
  return <PolicyPageContent tenantSlug={SITE.defaultTenantSlug} kind="privacy" />;
}

// Dynamic rendering — this page fetches live data from the ERP backend
// which must be reachable at request time (not build time).
export const dynamic = 'force-dynamic';
