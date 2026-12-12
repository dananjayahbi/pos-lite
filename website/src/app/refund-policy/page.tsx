// Top-level Refund Policy page at /refund-policy — renders for the default
// tenant with a clean URL (no tenant slug prefix).

import type { Metadata } from 'next';
import { PolicyPageContent } from '@/components/website/shared-pages/PolicyPageContent';
import { SITE } from '@/config/site';

export const metadata: Metadata = {
  title: 'Refund Policy',
  description:
    'Our returns, refunds, exchanges and damaged-item policy, including timelines and eligibility.',
  alternates: { canonical: '/refund-policy' },
};

export default function RefundPolicyRootPage() {
  return <PolicyPageContent tenantSlug={SITE.defaultTenantSlug} kind="refund" />;
}

// Dynamic rendering — this page fetches live data from the ERP backend
// which must be reachable at request time (not build time).
export const dynamic = 'force-dynamic';
