import type { Metadata } from 'next';
import { PolicyPageContent } from '@/components/website/shared-pages/PolicyPageContent';
import { buildPolicyMetadata } from '@/lib/policyMetadata';

interface PrivacyPolicyPageProps {
  params: Promise<{ tenantSlug: string }>;
}

export default async function PrivacyPolicyPage({ params }: PrivacyPolicyPageProps) {
  const { tenantSlug } = await params;
  return <PolicyPageContent tenantSlug={tenantSlug} kind="privacy" />;
}

export async function generateMetadata({ params }: PrivacyPolicyPageProps): Promise<Metadata> {
  const { tenantSlug } = await params;
  return buildPolicyMetadata('privacy', tenantSlug);
}

// Dynamic rendering — this page fetches live data from the ERP backend
// which must be reachable at request time (not build time).
export const dynamic = 'force-dynamic';
