import type { Metadata } from 'next';
import { PolicyPageContent } from '@/components/website/shared-pages/PolicyPageContent';
import { buildPolicyMetadata } from '@/lib/policyMetadata';

interface RefundPolicyPageProps {
  params: Promise<{ tenantSlug: string }>;
}

export default async function RefundPolicyPage({ params }: RefundPolicyPageProps) {
  const { tenantSlug } = await params;
  return <PolicyPageContent tenantSlug={tenantSlug} kind="refund" />;
}

export async function generateMetadata({ params }: RefundPolicyPageProps): Promise<Metadata> {
  const { tenantSlug } = await params;
  return buildPolicyMetadata('refund', tenantSlug);
}

// Dynamic rendering — this page fetches live data from the ERP backend
// which must be reachable at request time (not build time).
export const dynamic = 'force-dynamic';
