import type { Metadata } from 'next';
import { PolicyPageContent } from '@/components/website/shared-pages/PolicyPageContent';
import { buildPolicyMetadata } from '@/lib/policyMetadata';

interface TermsAndConditionsPageProps {
  params: Promise<{ tenantSlug: string }>;
}

export default async function TermsAndConditionsPage({ params }: TermsAndConditionsPageProps) {
  const { tenantSlug } = await params;
  return <PolicyPageContent tenantSlug={tenantSlug} kind="terms" />;
}

export async function generateMetadata({ params }: TermsAndConditionsPageProps): Promise<Metadata> {
  const { tenantSlug } = await params;
  return buildPolicyMetadata('terms', tenantSlug);
}

// Dynamic rendering — this page fetches live data from the ERP backend
// which must be reachable at request time (not build time).
export const dynamic = 'force-dynamic';
