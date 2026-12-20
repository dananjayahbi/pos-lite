// Top-level Terms & Conditions page at /terms-and-conditions — renders for the
// default tenant with a clean URL (no tenant slug prefix).

import type { Metadata } from 'next';
import { PolicyPageContent } from '@/components/website/shared-pages/PolicyPageContent';
import { SITE } from '@/config/site';

export const metadata: Metadata = {
  title: 'Terms & Conditions',
  description:
    'The terms that govern your use of our website, orders, payments, delivery and returns.',
  alternates: { canonical: '/terms-and-conditions' },
};

export default function TermsAndConditionsRootPage() {
  return <PolicyPageContent tenantSlug={SITE.defaultTenantSlug} kind="terms" />;
}

// Dynamic rendering — this page fetches live data from the ERP backend
// which must be reachable at request time (not build time).
export const dynamic = 'force-dynamic';
